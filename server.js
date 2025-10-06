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

const endPeerConnection = (socketId) => {
    const peerId = userPairs.get(socketId);
    if (peerId) {
        io.to(peerId).emit('partner_left');
        userPairs.delete(socketId);
        userPairs.delete(peerId);
    }
    waitingUsers.delete(socketId);
};

io.on('connection', (socket) => {
  console.log(`[Connect] User connected: ${socket.id}`);
  if (!recentlyConnected.has(socket.id)) {
      recentlyConnected.set(socket.id, new Set());
  }

  socket.on('find_partner', () => {
    console.log(`[Search] User ${socket.id} is looking for a partner.`);
    endPeerConnection(socket.id); 

    const seenPartners = recentlyConnected.get(socket.id);
    let partnerFound = false;

    for (const potentialPartnerId of waitingUsers) {
        if (!seenPartners.has(potentialPartnerId)) {
            waitingUsers.delete(potentialPartnerId);
            
            seenPartners.add(potentialPartnerId);
            recentlyConnected.get(potentialPartnerId).add(socket.id);

            userPairs.set(socket.id, potentialPartnerId);
            userPairs.set(potentialPartnerId, socket.id);
            
            console.log(`[Pairing] Pairing ${socket.id} and ${potentialPartnerId}`);
            io.to(socket.id).emit('partner_found', { peerId: potentialPartnerId, initiator: true });
            io.to(potentialPartnerId).emit('partner_found', { peerId: socket.id, initiator: false });

            partnerFound = true;
            break;
        }
    }

    if (!partnerFound) {
        console.log(`[Wait] No available partners for ${socket.id}. Adding to waiting pool.`);
        waitingUsers.add(socket.id);
    }
  });
  
  socket.on('webrtc_signal', (data) => io.to(data.peerId).emit('webrtc_signal', { signal: data.signal }));
  socket.on('ice_candidate', (data) => io.to(data.peerId).emit('ice_candidate', { candidate: data.candidate }));
  
  socket.on('disconnect', () => {
    console.log(`[Disconnect] User disconnected: ${socket.id}`);
    endPeerConnection(socket.id);
    recentlyConnected.delete(socket.id);
  });
});

server.listen(PORT, () => {
  console.log(`Server is live on http://localhost:${PORT}`);
});