import { Socket, Server } from 'socket.io';
import { serverUsers } from '../../index';

export function setupVideoCallHandlers(socket: Socket, io: Server) {
    // Start video call
    socket.on('start-video-call', (data: { serverPin: string, username: string }) => {
        const { serverPin, username } = data;
        console.log(`${username} started video call in server ${serverPin}`);

        io.to(serverPin).emit('video-call-started', {
            participants: Array.from(serverUsers[serverPin] || []),
            initiator: username
        });
    });

    // End video call
    socket.on('end-video-call', (data: { serverPin: string, username: string }) => {
        const { serverPin, username } = data;
        console.log(`${username} ended video call in server ${serverPin}`);

        io.to(serverPin).emit('video-call-ended', { username });
    });
}