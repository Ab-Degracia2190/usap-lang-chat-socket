import { Socket, Server } from 'socket.io';

export function setupVoiceRecordHandlers(socket: Socket, io: Server) {
    socket.on('start-voice-recording', (data: { serverPin: string, username: string }) => {
        const { serverPin, username } = data;
        console.log(`${username} started voice recording in server ${serverPin}`);

        socket.to(serverPin).emit('voice-recording-started', { username });
    });

    socket.on('stop-voice-recording', (data: { serverPin: string, username: string }) => {
        const { serverPin, username } = data;
        console.log(`${username} stopped voice recording in server ${serverPin}`);

        socket.to(serverPin).emit('voice-recording-stopped', { username });
    });

    socket.on('voice-message', (data: { serverPin: string, username: string, audioData: any }) => {
        const { serverPin, username, audioData } = data;
        console.log(`${username} sent voice message in server ${serverPin}`);

        const voiceMessage = {
            id: Date.now(),
            type: 'voice',
            sender: username,
            audioData,
            time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        };

        socket.to(serverPin).emit('voice-message', voiceMessage);
    });
}