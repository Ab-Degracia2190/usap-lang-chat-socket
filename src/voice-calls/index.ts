import { Socket, Server } from 'socket.io';
import { serverUsers, activeCalls } from '../../index';

export function setupVoiceCallHandlers(socket: Socket, io: Server) {
    socket.on('start-voice-call', (data: { serverPin: string, username: string }) => {
        const { serverPin, username } = data;
        console.log(`${username} started voice call in server ${serverPin}`);

        io.to(serverPin).emit('voice-call-started', {
            participants: Array.from(serverUsers[serverPin] || []),
            initiator: username
        });
    });

    // End voice call
    socket.on('end-voice-call', (data: { serverPin: string; username: string; callId?: string }) => {
        const { serverPin, username, callId } = data;
        console.log(`${username} ended voice call ${callId || 'unknown'} in server ${serverPin}`);

        if (activeCalls[serverPin] && (!callId || activeCalls[serverPin].callId === callId)) {
            const participants = Array.from(activeCalls[serverPin].participants);
            delete activeCalls[serverPin];

            participants.forEach((participant) => {
                const targetSocket = Array.from(io.sockets.sockets.values()).find(
                    (s) => (s as any).username === participant && (s as any).serverPin === serverPin
                );
                if (targetSocket) {
                    targetSocket.emit('voice-call-ended', { username });
                }
            });
        }
    });

    // WebRTC signaling handlers
    socket.on('call-offer', (data: { offer: RTCSessionDescriptionInit, targetUserId: string, callId: string }) => {
        const { offer, targetUserId, callId } = data;
        const fromUserId = (socket as any).username;
        const serverPin = (socket as any).serverPin;

        console.log(`Forwarding call-offer from ${fromUserId} to ${targetUserId} for call ${callId}`);
        const targetSocket = Array.from(io.sockets.sockets.values()).find(
            s => (s as any).username === targetUserId && (s as any).serverPin === serverPin
        );

        if (targetSocket) {
            targetSocket.emit('call-offer', { offer, fromUserId, callId });
        } else {
            console.warn(`Target user ${targetUserId} not found in server ${serverPin}`);
        }
    });

    socket.on('call-answer', (data: { answer: RTCSessionDescriptionInit, targetUserId: string, callId: string }) => {
        const { answer, targetUserId, callId } = data;
        const fromUserId = (socket as any).username;
        const serverPin = (socket as any).serverPin;

        console.log(`Forwarding call-answer from ${fromUserId} to ${targetUserId} for call ${callId}`);
        const targetSocket = Array.from(io.sockets.sockets.values()).find(
            s => (s as any).username === targetUserId && (s as any).serverPin === serverPin
        );

        if (targetSocket) {
            targetSocket.emit('call-answer', { answer, fromUserId, callId });
        } else {
            console.warn(`Target user ${targetUserId} not found in server ${serverPin}`);
        }
    });

    socket.on('ice-candidate', (data: { candidate: RTCIceCandidateInit, targetUserId: string, callId: string }) => {
        const { candidate, targetUserId, callId } = data;
        const fromUserId = (socket as any).username;
        const serverPin = (socket as any).serverPin;

        console.log(`Forwarding ICE candidate from ${fromUserId} to ${targetUserId} for call ${callId}`);
        const targetSocket = Array.from(io.sockets.sockets.values()).find(
            s => (s as any).username === targetUserId && (s as any).serverPin === serverPin
        );

        if (targetSocket) {
            targetSocket.emit('ice-candidate', { candidate, fromUserId, callId });
        } else {
            console.warn(`Target user ${targetUserId} not found in server ${serverPin}`);
        }
    });

    // Call management handlers
    socket.on('initiate-call', (data: {
        callId: string;
        from: string;
        targetUsers: string[];
        serverPin: string;
        callType: 'voice' | 'video'
    }) => {
        const { callId, from, targetUsers, serverPin, callType } = data;
        console.log(`${from} is initiating ${callType} call ${callId} to users: ${targetUsers.join(', ')} in server ${serverPin}`);

        if (!activeCalls[serverPin]) {
            activeCalls[serverPin] = {
                callId,
                participants: new Set([from])
            };
        }

        targetUsers.forEach(targetUser => {
            const targetSocket = Array.from(io.sockets.sockets.values()).find(
                s => (s as any).username === targetUser && (s as any).serverPin === serverPin
            );

            if (targetSocket) {
                targetSocket.emit('incoming-call', {
                    from,
                    callId,
                    callType
                });
                console.log(`Sent incoming-call to ${targetUser} for call ${callId}`);
            } else {
                console.warn(`Target user ${targetUser} not found in server ${serverPin}`);
            }
        });
    });

    socket.on('accept-call', (data: {
        callId: string;
        from: string;
        serverPin: string;
        username: string
    }) => {
        const { callId, from, serverPin, username } = data;
        console.log(`${username} accepted call ${callId} from ${from} in server ${serverPin}`);

        if (activeCalls[serverPin]) {
            activeCalls[serverPin].participants.add(username);
        }

        const callerSocket = Array.from(io.sockets.sockets.values()).find(
            s => (s as any).username === from && (s as any).serverPin === serverPin
        );

        if (callerSocket) {
            callerSocket.emit('call-accepted', {
                by: username,
                callId,
                participants: Array.from(activeCalls[serverPin]?.participants || [])
            });
            console.log(`Notified ${from} that ${username} accepted call ${callId}`);
        }

        io.to(serverPin).emit('voice-call-started', {
            participants: Array.from(activeCalls[serverPin]?.participants || []),
            callId,
            initiator: username
        });
    });

    socket.on('decline-call', (data: {
        callId: string;
        from: string;
        serverPin: string;
        username: string
    }) => {
        const { callId, from, serverPin, username } = data;
        console.log(`${username} declined call ${callId} from ${from} in server ${serverPin}`);

        const callerSocket = Array.from(io.sockets.sockets.values()).find(
            s => (s as any).username === from && (s as any).serverPin === serverPin
        );

        if (callerSocket) {
            callerSocket.emit('call-declined', {
                by: username,
                callId
            });
            console.log(`Notified ${from} that ${username} declined call ${callId}`);
        }
    });

    socket.on('cancel-call', (data: {
        callId: string;
        serverPin: string;
        targetUsers: string[]
    }) => {
        const { callId, serverPin, targetUsers } = data;
        const username = (socket as any).username;
        console.log(`${username} cancelled call ${callId} in server ${serverPin}`);

        if (activeCalls[serverPin] && activeCalls[serverPin].callId === callId) {
            delete activeCalls[serverPin];
        }

        targetUsers.forEach(targetUser => {
            const targetSocket = Array.from(io.sockets.sockets.values()).find(
                s => (s as any).username === targetUser && (s as any).serverPin === serverPin
            );

            if (targetSocket) {
                targetSocket.emit('call-cancelled', {
                    from: username,
                    callId
                });
                console.log(`Notified ${targetUser} that call ${callId} was cancelled`);
            }
        });
    });
}