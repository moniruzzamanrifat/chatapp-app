document.addEventListener('DOMContentLoaded', () => {
    // --- DOM Element Selection ---
    const localVideo = document.getElementById('localVideo');
    const remoteVideo = document.getElementById('remoteVideo');
    const connectingOverlay = document.getElementById('connecting-overlay');
    const remoteProfileBar = document.getElementById('remoteProfileBar');
    const controlsContainer = document.getElementById('controls-container');
    const micBtn = document.getElementById('micBtn');
    const camBtn = document.getElementById('camBtn');
    const nextBtn = document.getElementById('nextBtn');
    const endBtn = document.getElementById('endBtn');
    const chatBtn = document.getElementById('chatBtn');
    const closeChatBtn = document.getElementById('closeChatBtn');
    const chatPanel = document.getElementById('chatPanel');
    const chatForm = document.getElementById('chatForm');
    const chatInput = document.getElementById('chatInput');
    const chatMessages = document.getElementById('chatMessages');
    const wrapper = document.querySelector('.streaming-page-wrapper');

    // --- State Variables ---
    let localStream;
    let peerConnection;
    let dataChannel;
    let peerId;
    let isMicOn = true;
    let isCamOn = true;

    // --- STUN/TURN Server Configuration ---
    const iceServers = {
  iceServers: [
    // Google STUN servers
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun3.l.google.com:19302' },
    { urls: 'stun:stun4.l.google.com:19302' },

    // Mozilla STUN
    { urls: 'stun:stun.services.mozilla.com' },

    // Other public STUN servers
    { urls: 'stun:stun.stunprotocol.org:3478' },
    { urls: 'stun:stun.ekiga.net' },
    { urls: 'stun:stun.freeswitch.org' },
    { urls: 'stun:stun.ideasip.com' },
    { urls: 'stun:stun.iptel.org' },
    { urls: 'stun:stun.voipbuster.com' },
    { urls: 'stun:stun.voxgratia.org' },
    { urls: 'stun:stun.counterpath.net' },
    { urls: 'stun:stun.sipgate.net' },

    // Public TURN server (limited free relay)
    {
      urls: 'turn:openrelay.metered.ca:80',
      username: 'openrelayproject',
      credential: 'openrelayproject'
    },
    {
      urls: 'turn:openrelay.metered.ca:443',
      username: 'openrelayproject',
      credential: 'openrelayproject'
    },
    {
      urls: 'turn:openrelay.metered.ca:443?transport=tcp',
      username: 'openrelayproject',
      credential: 'openrelayproject'
    }
  ],
};


    // --- Socket.IO Connection ---
    const socket = io();

    // --- Core WebRTC Functions ---
    const startSearch = async () => {
        console.log('[STEP 1] Starting search...');
        showSearchingUI();
        if (peerConnection) cleanupConnection();

        try {
            if (!localStream) {
                const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
                console.log('[STEP 2] Media stream acquired.');
                localStream = stream;
                localVideo.srcObject = stream;
                localVideo.classList.add('visible');
            }
            socket.emit('find_partner');
        } catch (err) {
            console.error("getUserMedia error:", err);
            alert("Could not access camera/microphone. Please check permissions.");
        }
    };

    const cleanupConnection = () => {
        if (peerConnection) {
            peerConnection.close();
            peerConnection = null;
        }
        remoteVideo.srcObject = null;
        remoteVideo.classList.remove('visible');
        chatMessages.innerHTML = '';
    };

    const createPeerConnection = async ({ peerId: partnerId, initiator }) => {
        console.log(`[STEP 3] Partner found: ${partnerId}. Initiator: ${initiator}`);
        peerId = partnerId;

        console.log('[STEP 4] RTCPeerConnection created.');
        peerConnection = new RTCPeerConnection(iceServers);

        console.log('[STEP 5] Local stream tracks added...');
        localStream.getTracks().forEach(track => {
            peerConnection.addTrack(track, localStream);
        });

        if (initiator) {
            const channel = peerConnection.createDataChannel('chat');
            setupDataChannel(channel);
        } else {
            peerConnection.ondatachannel = (event) => setupDataChannel(event.channel);
        }

        peerConnection.onicecandidate = (event) => {
            if (event.candidate) {
                socket.emit('ice_candidate', { peerId, candidate: event.candidate });
            }
        };

        peerConnection.ontrack = (event) => {
            console.log('✅✅✅ [SUCCESS] Remote stream received...');
            hideSearchingUI();
            remoteVideo.srcObject = event.streams[0];
            remoteVideo.classList.add('visible');
        };

        peerConnection.onconnectionstatechange = () => {
            if (peerConnection.connectionState === 'disconnected' || peerConnection.connectionState === 'closed' || peerConnection.connectionState === 'failed') {
                console.log("Connection lost. Finding new partner...");
                startSearch();
            }
        };

        if (initiator) {
            console.log('[STEP 6a - Initiator] Creating SDP offer...');
            const offer = await peerConnection.createOffer();
            await peerConnection.setLocalDescription(offer);
            console.log('[STEP 7a - Initiator] SDP offer created and set. Sending...');
            socket.emit('webrtc_signal', { peerId, signal: offer });
        }
    };

    const setupDataChannel = (channel) => {
        dataChannel = channel;
        dataChannel.onopen = () => console.log('Data channel open.');
        dataChannel.onmessage = (event) => appendMessage(event.data, 'stranger');
    };

    // --- Socket.IO Event Handlers ---
    socket.on('partner_found', createPeerConnection);

    socket.on('webrtc_signal', async ({ signal }) => {
        if (peerConnection) {
            if (signal.type === 'offer') {
                console.log('[STEP 6b - Receiver] Received SDP offer.');
                await peerConnection.setRemoteDescription(new RTCSessionDescription(signal));
                console.log('[STEP 7b - Receiver] Creating SDP answer...');
                const answer = await peerConnection.createAnswer();
                await peerConnection.setLocalDescription(answer);
                console.log('[STEP 8b - Receiver] SDP answer created and set. Sending...');
                socket.emit('webrtc_signal', { peerId, signal: answer });
            } else if (signal.type === 'answer') {
                console.log('[STEP 8a - Initiator] Received SDP answer.');
                await peerConnection.setRemoteDescription(new RTCSessionDescription(signal));
                console.log('[STEP 9a - Initiator] Remote description set.');
            }
        }
    });

    socket.on('ice_candidate', ({ candidate }) => {
        if (peerConnection) {
            peerConnection.addIceCandidate(new RTCIceCandidate(candidate));
        }
    });

    socket.on('partner_left', () => {
        console.log("Partner disconnected. Finding new partner...");
        startSearch();
    });

    // --- UI Helper Functions ---
    const showSearchingUI = () => {
        connectingOverlay.style.display = 'flex';
        remoteProfileBar.classList.remove('visible');
    };

    const hideSearchingUI = () => {
        connectingOverlay.style.display = 'none';
        remoteProfileBar.classList.add('visible');
    };

    const appendMessage = (text, sender) => {
        const msgEl = document.createElement('div');
        msgEl.classList.add('message', sender === 'me' ? 'you' : 'stranger');
        msgEl.textContent = text;
        chatMessages.appendChild(msgEl);
        chatMessages.scrollTop = chatMessages.scrollHeight;
    };

    // --- UI Event Listeners ---
    micBtn.addEventListener('click', () => {
        isMicOn = !isMicOn;
        localStream.getAudioTracks()[0].enabled = isMicOn;
        micBtn.classList.toggle('toggled', !isMicOn);
        micBtn.innerHTML = isMicOn ? '<i class="fas fa-microphone"></i>' : '<i class="fas fa-microphone-slash"></i>';
    });

    camBtn.addEventListener('click', () => {
        isCamOn = !isCamOn;
        localStream.getVideoTracks()[0].enabled = isCamOn;
        camBtn.classList.toggle('toggled', !isCamOn);
        camBtn.innerHTML = isCamOn ? '<i class="fas fa-video"></i>' : '<i class="fas fa-video-slash"></i>';
    });

    nextBtn.addEventListener('click', startSearch);

    endBtn.addEventListener('click', () => {
        window.location.href = '/'; // Redirect to home page
    });

    const toggleChat = () => wrapper.classList.toggle('chat-open');
    chatBtn.addEventListener('click', toggleChat);

    closeChatBtn.addEventListener('click', toggleChat);

    chatForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const text = chatInput.value.trim();
        if (text && dataChannel && dataChannel.readyState === 'open') {
            dataChannel.send(text);
            appendMessage(text, 'me');
            chatInput.value = '';
        }
    });

    // --- Initial Call ---
    startSearch();
});