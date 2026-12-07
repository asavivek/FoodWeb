import { useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import { useAuthStore } from '../store/authStore';
import { getAccessTokenMemory } from '../services/api';

let sharedSocket = null;

export function getSocket() {
  return sharedSocket;
}

export function useSocketConnection() {
  const { isAuthenticated, user } = useAuthStore();
  const [socket, setSocket] = useState(null);

  useEffect(() => {
    if (!isAuthenticated || !user) {
      if (sharedSocket) {
        sharedSocket.disconnect();
        sharedSocket = null;
        setSocket(null);
      }
      return;
    }

    const socketUrl = import.meta.env.VITE_SOCKET_URL || window.location.origin;
    const token = getAccessTokenMemory();

    const s = io(socketUrl, {
      withCredentials: true,
      auth: token ? { token } : undefined,
      transports: ['websocket', 'polling'],
    });

    sharedSocket = s;
    setSocket(s);

    return () => {
      s.disconnect();
      if (sharedSocket === s) sharedSocket = null;
    };
  }, [isAuthenticated, user?._id]);

  return socket;
}
