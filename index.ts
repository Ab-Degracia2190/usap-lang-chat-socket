import 'dotenv/config';
import express from 'express';
import http from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import { setupMessageHandlers } from './src/messages';
import { setupVideoCallHandlers } from './src/video-calls';
import { setupVoiceCallHandlers } from './src/voice-calls';
import { setupVoiceRecordHandlers } from './src/voice-records';

const app = express();
app.use(cors());

const server = http.createServer(app);
const CLIENT = process.env.APP_CLIENT_URL as string;

const io = new Server(server, {
  cors: {
    origin: CLIENT,
    methods: ["GET", "POST"]
  }
});

// Shared state - could be moved to a separate state management file if needed
export const serverUsers: { [serverPin: string]: Set<string> } = {};
export const activeCalls: { [serverPin: string]: { callId: string; participants: Set<string> } } = {};
export const createdLobbies: Set<string> = new Set();
export const userSockets: { [socketId: string]: { username: string; serverPin: string } } = {};
// Track user reconnections to prevent duplicate messages
export const userLastSeen: { [userKey: string]: number } = {};

// Helper function to clean up user from server
const cleanupUserFromServer = (username: string, serverPin: string, socketId: string, emitLeaveMessage: boolean = true) => {
  if (serverUsers[serverPin]) {
    serverUsers[serverPin].delete(username);

    if (serverUsers[serverPin].size === 0) {
      delete serverUsers[serverPin];
      delete activeCalls[serverPin];
      // Don't remove from createdLobbies - keep the lobby alive
    } else {
      const remainingUsers = Array.from(serverUsers[serverPin]);
      io.to(serverPin).emit('users', {
        serverPin,
        users: remainingUsers
      });
    }
  }

  if (activeCalls[serverPin]) {
    activeCalls[serverPin].participants.delete(username);
    if (activeCalls[serverPin].participants.size === 0) {
      delete activeCalls[serverPin];
      io.to(serverPin).emit('voice-call-ended', { username });
    } else {
      io.to(serverPin).emit('user-left-call', { username });
    }
  }

  // Clean up userSockets tracking
  delete userSockets[socketId];

  // Set last seen timestamp for reconnection detection
  const userKey = `${username}:${serverPin}`;
  userLastSeen[userKey] = Date.now();
};

io.on('connection', (socket) => {
  console.log('A client connected:', socket.id);

  // Handle lobby creation
  socket.on('create-lobby', (data: { pin: string }, callback) => {
    const { pin } = data;

    if (createdLobbies.has(pin) || (serverUsers[pin] && serverUsers[pin].size > 0)) {
      if (callback) {
        callback({
          success: false,
          message: 'A lobby with this PIN already exists'
        });
      }
      return;
    }

    createdLobbies.add(pin);
    console.log(`Lobby created with PIN: ${pin}`);

    if (callback) {
      callback({
        success: true,
        message: 'Lobby created successfully'
      });
    }
  });

  // Handle PIN validation for joining
  socket.on('validate-pin', (data: { pin: string }, callback) => {
    const { pin } = data;

    const pinExists = createdLobbies.has(pin) ||
      (serverUsers.hasOwnProperty(pin) && serverUsers[pin].size > 0);

    console.log(`PIN validation for ${pin}: ${pinExists ? 'EXISTS' : 'NOT FOUND'}`);

    if (callback) {
      callback({
        exists: pinExists,
        message: pinExists ? 'PIN is valid' : 'PIN does not exist'
      });
    }
  });

  // Existing validate-server handler (keeping for backward compatibility)
  socket.on('validate-server', (data: { serverPin: string }, callback) => {
    const { serverPin } = data;
    const serverExists = createdLobbies.has(serverPin) ||
      (serverUsers.hasOwnProperty(serverPin) && serverUsers[serverPin].size > 0);

    if (callback) {
      callback({
        exists: serverExists,
        message: serverExists ? 'Server found' : 'Server with that PIN does not exist'
      });
    }
  });

  // Handle user joining
  socket.on('join', (data: { username: string, serverPin: string, isCreating?: boolean }, callback) => {
    const { username, serverPin, isCreating = false } = data;

    // Check if this socket has already joined a server
    if (userSockets[socket.id]) {
      const existingConnection = userSockets[socket.id];
      console.log(`Socket ${socket.id} already joined server ${existingConnection.serverPin} as ${existingConnection.username}`);
      
      // If they're trying to join the same server with the same username, just confirm success
      if (existingConnection.serverPin === serverPin && existingConnection.username === username) {
        if (callback) {
          callback({ success: true, message: 'Already joined server' });
        }
        return;
      }
      
      // If they're trying to join a different server or with different username, clean up first
      console.log(`Cleaning up previous connection for socket ${socket.id}`);
      cleanupUserFromServer(existingConnection.username, existingConnection.serverPin, socket.id, false);
      socket.leave(existingConnection.serverPin);
      
      // Emit leave message for the previous server
      socket.to(existingConnection.serverPin).emit('message', {
        id: Date.now(),
        text: `${existingConnection.username} has left the server`,
        sender: 'System',
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      });
    }

    const serverExists = createdLobbies.has(serverPin) ||
      (serverUsers.hasOwnProperty(serverPin) && serverUsers[serverPin].size > 0);

    if (!isCreating && !serverExists) {
      if (callback) {
        callback({ success: false, message: 'Server with that PIN does not exist' });
      }
      return;
    }

    // Check if username is already taken by another socket
    if (serverUsers[serverPin]) {
      let usernameTaken = false;
      for (const [socketId, userInfo] of Object.entries(userSockets)) {
        if (userInfo.serverPin === serverPin && userInfo.username === username && socketId !== socket.id) {
          usernameTaken = true;
          break;
        }
      }
      
      if (usernameTaken) {
        if (callback) {
          callback({ success: false, message: 'Username is already taken in this server' });
        }
        return;
      }
    }

    if (!serverExists) {
      console.log(`Creating new server: ${serverPin}`);
      createdLobbies.add(serverPin);
    }

    // Check if this is a reconnection (user was seen recently)
    const userKey = `${username}:${serverPin}`;
    const lastSeen = userLastSeen[userKey];
    const isReconnection = lastSeen && (Date.now() - lastSeen) < 5000; // 5 second window for reconnection

    // Track this socket's connection
    userSockets[socket.id] = { username, serverPin };
    (socket as any).username = username;
    (socket as any).serverPin = serverPin;

    socket.join(serverPin);

    if (!serverUsers[serverPin]) {
      serverUsers[serverPin] = new Set<string>();
    }

    const wasAlreadyInServer = serverUsers[serverPin].has(username);
    serverUsers[serverPin].add(username);

    const usersList = Array.from(serverUsers[serverPin]);

    io.to(serverPin).emit('users', {
      serverPin,
      users: usersList
    });

    // Only emit join message if user wasn't already in the server AND it's not a quick reconnection
    if (!wasAlreadyInServer && !isReconnection) {
      socket.to(serverPin).emit('message', {
        id: Date.now(),
        text: `${username} has joined the server`,
        sender: 'System',
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      });
      console.log(`Emitted join message for ${username} in server ${serverPin}`);
    } else if (isReconnection) {
      console.log(`${username} reconnected to server ${serverPin} (suppressed join message)`);
    }

    // Clear the last seen timestamp since user is now active
    delete userLastSeen[userKey];

    if (callback) {
      callback({ success: true, message: 'Successfully joined server' });
    }

    console.log(`${username} joined server ${serverPin}. Total users: ${usersList.length}`);
    console.log(`Users in server ${serverPin}:`, usersList);
  });

  // Setup modular handlers
  setupMessageHandlers(socket, io);
  setupVideoCallHandlers(socket, io);
  setupVoiceCallHandlers(socket, io);
  setupVoiceRecordHandlers(socket, io);

  // Handle disconnect
  socket.on('disconnect', () => {
    const socketInfo = userSockets[socket.id];
    
    if (socketInfo) {
      const { username, serverPin } = socketInfo;
      
      console.log(`${username} disconnecting from server ${serverPin}`);
      
      // Use setTimeout to delay the leave message - this gives time for reconnection
      setTimeout(() => {
        // Check if user has reconnected in the meantime
        const userKey = `${username}:${serverPin}`;
        const userStillExists = Object.values(userSockets).some(
          userInfo => userInfo.username === username && userInfo.serverPin === serverPin
        );
        
        if (!userStillExists) {
          // User hasn't reconnected, emit leave message
          io.to(serverPin).emit('message', {
            id: Date.now(),
            text: `${username} has left the server`,
            sender: 'System',
            time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          });
          console.log(`Emitted leave message for ${username} from server ${serverPin}`);
        } else {
          console.log(`${username} reconnected to server ${serverPin} (suppressed leave message)`);
        }
      }, 2000); // 2 second delay
      
      // Clean up user from server immediately
      cleanupUserFromServer(username, serverPin, socket.id, false);

      console.log(`${username} disconnected from server ${serverPin}`);
    } else {
      console.log('Anonymous user disconnected');
      // Still clean up userSockets just in case
      delete userSockets[socket.id];
    }
  });
});

app.get('/', (req, res) => {
  res.send('WebSocket Server for PIN-based Chat Servers');
});

const APP_CHAT_SOCKET_PORT = process.env.APP_CHAT_SOCKET_PORT;
server.listen(APP_CHAT_SOCKET_PORT, () => {
  console.log(`Server running on APP_CHAT_SOCKET_PORT ${APP_CHAT_SOCKET_PORT}`);
});