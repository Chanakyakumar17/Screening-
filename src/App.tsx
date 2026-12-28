import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { auth, testFirestoreConnection } from './lib/firebase';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LandingPage } from './components/LandingPage';
import { HostSetupPage } from './components/HostSetupPage';
import { JoinScreeningPage } from './components/JoinScreeningPage';
import { ScreeningRoom } from './components/ScreeningRoom';
import { RoomEndedPage } from './components/RoomEndedPage';
import { NotFoundPage } from './components/NotFoundPage';
import type { AuthorizedRoomState, ChatMessageDTO } from './shared/types';

type RouteState =
  | { view: 'home' }
  | { view: 'host' }
  | { view: 'join'; roomId?: string }
  | { view: 'room'; roomId: string }
  | { view: 'ended'; title?: string; reason?: string }
  | { view: '404' };

function parseLocationPath(pathname: string): RouteState {
  if (pathname === '/' || pathname === '') return { view: 'home' };
  if (pathname === '/host') return { view: 'host' };
  if (pathname === '/join') return { view: 'join' };
  const roomMatch = pathname.match(/^\/room\/([a-zA-Z0-9_-]{4,64})$/);
  if (roomMatch) {
    return { view: 'join', roomId: roomMatch[1] };
  }
  return { view: '404' };
}

export default function App() {
  const [route, setRoute] = useState<RouteState>(() => parseLocationPath(window.location.pathname));
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  // Active authorized session held strictly in React memory (never raw tokens in localStorage)
  const [activeRoom, setActiveRoom] = useState<AuthorizedRoomState | null>(null);
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [initialMessages, setInitialMessages] = useState<ChatMessageDTO[]>([]);
  const [initialLocalActive, setInitialLocalActive] = useState(false);
  const [localFile, setLocalFile] = useState<File | null>(null);
  const [localObjectUrl, setLocalObjectUrl] = useState<string | null>(null);

  useEffect(() => {
    void testFirestoreConnection();
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  const navigate = useCallback((path: string, nextRoute: RouteState) => {
    if (window.location.pathname !== path) {
      window.history.pushState({}, '', path);
    }
    setRoute(nextRoute);
    window.scrollTo({ top: 0 });
  }, []);

  useEffect(() => {
    const onPopState = () => {
      const parsed = parseLocationPath(window.location.pathname);
      if (parsed.view === 'join' && parsed.roomId && activeRoom?.roomId === parsed.roomId && sessionToken) {
        setRoute({ view: 'room', roomId: parsed.roomId });
      } else {
        setRoute(parsed);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [activeRoom, sessionToken]);

  const clearSession = useCallback(() => {
    setActiveRoom(null);
    setSessionToken(null);
    setInitialMessages([]);
    setInitialLocalActive(false);
    setLocalFile(null);
    setLocalObjectUrl(null);
  }, []);

  return (
    <ErrorBoundary>
      {route.view === 'home' && (
        <LandingPage
          hostSignedInName={user?.displayName || null}
          onHostClick={() => navigate('/host', { view: 'host' })}
          onJoinClick={() => navigate('/join', { view: 'join' })}
        />
      )}

      {route.view === 'host' && (
        <HostSetupPage
          user={user}
          authReady={authReady}
          onBackHome={() => navigate('/', { view: 'home' })}
          onRoomCreated={(room, hostToken, file, objUrl) => {
            setActiveRoom(room);
            setSessionToken(hostToken);
            setInitialMessages([]);
            setInitialLocalActive(false);
            setLocalFile(file);
            setLocalObjectUrl(objUrl);
            navigate(`/room/${room.roomId}`, { view: 'room', roomId: room.roomId });
          }}
        />
      )}

      {route.view === 'join' && (
        <JoinScreeningPage
          initialRoomId={route.roomId}
          onBackHome={() => navigate('/', { view: 'home' })}
          onNavigateRoom={(roomId) => navigate(`/room/${roomId}`, { view: 'join', roomId })}
          onApproved={(room, token, messages, streamActive) => {
            setActiveRoom(room);
            setSessionToken(token);
            setInitialMessages(messages);
            setInitialLocalActive(streamActive);
            setLocalFile(null);
            setLocalObjectUrl(null);
            navigate(`/room/${room.roomId}`, { view: 'room', roomId: room.roomId });
          }}
        />
      )}

      {route.view === 'room' && activeRoom && sessionToken ? (
        <ScreeningRoom
          initialRoom={activeRoom}
          sessionToken={sessionToken}
          initialMessages={initialMessages}
          initialLocalStreamActive={initialLocalActive}
          localFile={localFile}
          localObjectUrl={localObjectUrl}
          hostSignedIn={Boolean(user)}
          onLeave={() => {
            clearSession();
            navigate('/', { view: 'home' });
          }}
          onEnded={(reason, title) => {
            clearSession();
            setRoute({ view: 'ended', title, reason });
          }}
        />
      ) : route.view === 'room' ? (
        <JoinScreeningPage
          initialRoomId={route.roomId}
          onBackHome={() => navigate('/', { view: 'home' })}
          onNavigateRoom={(roomId) => navigate(`/room/${roomId}`, { view: 'join', roomId })}
          onApproved={(room, token, messages, streamActive) => {
            setActiveRoom(room);
            setSessionToken(token);
            setInitialMessages(messages);
            setInitialLocalActive(streamActive);
            navigate(`/room/${room.roomId}`, { view: 'room', roomId: room.roomId });
          }}
        />
      ) : null}

      {route.view === 'ended' && (
        <RoomEndedPage
          title={route.title}
          reason={route.reason}
          onReturnHome={() => navigate('/', { view: 'home' })}
          onHostNew={() => navigate('/host', { view: 'host' })}
        />
      )}

      {route.view === '404' && (
        <NotFoundPage onReturnHome={() => navigate('/', { view: 'home' })} />
      )}
    </ErrorBoundary>
  );
}
