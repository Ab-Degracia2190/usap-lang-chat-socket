import { Socket, Server } from 'socket.io';
import { serverUsers } from '../../index';

export function setupMessageHandlers(socket: Socket, io: Server) {
    // Handle message sending
    socket.on('message', (msg: any) => {
        const { serverPin } = msg;

        const messageWithId = {
            ...msg,
            id: Date.now()
        };

        socket.to(serverPin).emit('message', messageWithId);

        console.log(`Message from ${(socket as any).username} in server ${serverPin}: ${msg.text || 'attachment'}`);
    });

    // Handle getting users list
    socket.on('get-users', (data: { serverPin: string }) => {
        const { serverPin } = data;
        if (serverUsers[serverPin]) {
            const usersList = Array.from(serverUsers[serverPin]);
            socket.emit('users', {
                serverPin,
                users: usersList
            });
        }
    });
}