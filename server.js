const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;

// --- Express Configuration ---
// Set the view engine to EJS
app.set('view engine', 'ejs');
// Set the path to the views directory
app.set('views', path.join(__dirname, 'views'));
// Serve static files (CSS, client-side JS) from the 'public' directory
app.use(express.static(path.join(__dirname, 'public')));

// --- Routes ---
// Route for the home page
app.get('/', (req, res) => {
    res.render('home');
});

// Route for the streaming page
app.get('/streaming', (req, res) => {
    res.render('streaming');
});

// --- Socket.IO Signaling Logic (Scalable Matching) ---
const waitingUsers = new Set();
const userPairs = new Map();
const recentlyConnected = new Map();

// Helper: check whether a socket id is currently connected
const isSocketConnected = (id) => {
  try {
    return !!io.sockets.sockets.get(id);
  } catch (err) {
    return false;
  }
};

// Helper: emit safely to a socket if it's connected
const safeEmit = (toId, event, payload) => {
  if (!toId) return;
  try {
    const target = io.sockets.sockets.get(toId);
    if (target) target.emit(event, payload);
    else console.warn(`[SafeEmit] Target socket not found: ${toId} (event: ${event})`);
  } catch (err) {
    console.error(`[SafeEmit] Error emitting ${event} to ${toId}:`, err);
  }
};

const endPeerConnection = (socketId) => {
  try {
    const peerId = userPairs.get(socketId);
    if (peerId) {
      safeEmit(peerId, 'partner_left');
      userPairs.delete(socketId);
      userPairs.delete(peerId);
    }
    waitingUsers.delete(socketId);
  } catch (err) {
    console.error('[endPeerConnection] Error while ending peer connection for', socketId, err);
  }
};

io.on('connection', (socket) => {
  console.log(`[Connect] User connected: ${socket.id}`);
  if (!recentlyConnected.has(socket.id)) {
      recentlyConnected.set(socket.id, new Set());
  }

  socket.on('find_partner', () => {
    try {
      console.log(`[Search] User ${socket.id} is looking for a partner.`);
      endPeerConnection(socket.id);

      const seenPartners = recentlyConnected.get(socket.id) || new Set();
      let partnerFound = false;

      for (const potentialPartnerId of waitingUsers) {
        // Skip self and stale/disconnected sockets
        if (potentialPartnerId === socket.id) continue;
        if (!isSocketConnected(potentialPartnerId)) {
          waitingUsers.delete(potentialPartnerId);
          continue;
        }

        const otherSeen = recentlyConnected.get(potentialPartnerId);
        if (!otherSeen) {
          // If the other socket has no recentlyConnected record, skip it to avoid crashes
          waitingUsers.delete(potentialPartnerId);
          continue;
        }

        if (!seenPartners.has(potentialPartnerId)) {
          // remove from waiting pool and pair
          waitingUsers.delete(potentialPartnerId);

          seenPartners.add(potentialPartnerId);
          otherSeen.add(socket.id);

          userPairs.set(socket.id, potentialPartnerId);
          userPairs.set(potentialPartnerId, socket.id);

          console.log(`[Pairing] Pairing ${socket.id} and ${potentialPartnerId}`);
          safeEmit(socket.id, 'partner_found', { peerId: potentialPartnerId, initiator: true });
          safeEmit(potentialPartnerId, 'partner_found', { peerId: socket.id, initiator: false });

          partnerFound = true;
          break;
        }
      }

      if (!partnerFound) {
        console.log(`[Wait] No available partners for ${socket.id}. Adding to waiting pool.`);
        waitingUsers.add(socket.id);
      }
    } catch (err) {
      console.error('[find_partner] Error handling find_partner for', socket.id, err);
    }
  });
  
  socket.on('webrtc_signal', (data) => {
    try {
      if (!data || !data.peerId || !data.signal) {
        console.warn('[webrtc_signal] Malformed data from', socket.id, data);
        return;
      }
      if (!isSocketConnected(data.peerId)) {
        console.warn('[webrtc_signal] Target not connected:', data.peerId);
        return;
      }
      safeEmit(data.peerId, 'webrtc_signal', { signal: data.signal });
    } catch (err) {
      console.error('[webrtc_signal] Error forwarding signal from', socket.id, err);
    }
  });

  socket.on('ice_candidate', (data) => {
    try {
      if (!data || !data.peerId || !data.candidate) {
        console.warn('[ice_candidate] Malformed data from', socket.id, data);
        return;
      }
      if (!isSocketConnected(data.peerId)) {
        console.warn('[ice_candidate] Target not connected:', data.peerId);
        return;
      }
      safeEmit(data.peerId, 'ice_candidate', { candidate: data.candidate });
    } catch (err) {
      console.error('[ice_candidate] Error forwarding candidate from', socket.id, err);
    }
  });

  socket.on('disconnect', () => {
    try {
      console.log(`[Disconnect] User disconnected: ${socket.id}`);
      endPeerConnection(socket.id);
      recentlyConnected.delete(socket.id);
    } catch (err) {
      console.error('[disconnect] Error during disconnect cleanup for', socket.id, err);
    }
  });
});

// Global error handlers to avoid unexpected crashes from unhandled exceptions
process.on('uncaughtException', (err) => {
  console.error('[uncaughtException]', err);
});

process.on('unhandledRejection', (reason, p) => {
  console.error('[unhandledRejection] Promise rejected:', reason);
});

server.listen(PORT, () => {
  console.log(`Server is live on http://localhost:${PORT}`);
});