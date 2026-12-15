import { Routes, Route } from 'react-router-dom';
import { AppLayout } from '../components/layout/AppLayout.jsx';
import { Home } from '../pages/Home.jsx';
import { Session } from '../pages/Session.jsx';
import { Placeholder } from '../pages/Placeholder.jsx';
import { SearchPage } from '../pages/SearchPage.jsx';
import { QueuePage } from '../pages/QueuePage.jsx';
import { NowPlayingPage } from '../pages/NowPlayingPage.jsx';
import { LoginPage } from '../pages/LoginPage.jsx';
import { RegisterPage } from '../pages/RegisterPage.jsx';
import { ProfilePage } from '../pages/ProfilePage.jsx';
import { LibraryPage } from '../pages/LibraryPage.jsx';
import { PlaylistPage } from '../pages/PlaylistPage.jsx';
import { HistoryPage } from '../pages/HistoryPage.jsx';
import { SettingsPage } from '../pages/SettingsPage.jsx';
import { ProtectedRoute } from './ProtectedRoute.jsx';
import { GuestRoute } from './GuestRoute.jsx';
export function AppRoutes() {
  return (
    <Routes>
      <Route element={<GuestRoute />}>
        <Route path="login" element={<LoginPage />} />
        <Route path="register" element={<RegisterPage />} />
      </Route>
      <Route element={<AppLayout />}>
        <Route index element={<Home />} />
        <Route path="search" element={<SearchPage />} />
        <Route path="queue" element={<QueuePage />} />
        <Route path="now-playing" element={<NowPlayingPage />} />
        <Route path="session" element={<Session />} />
        <Route element={<ProtectedRoute />}>
          <Route path="session/:id" element={<Session />} />
          <Route path="library" element={<LibraryPage />} />
          <Route path="playlists/:id" element={<PlaylistPage />} />
          <Route path="history" element={<HistoryPage />} />
          <Route path="profile" element={<ProfilePage />} />
          <Route path="settings" element={<SettingsPage />} />
        </Route>
        <Route path="*" element={<Placeholder />} />
      </Route>
    </Routes>
  );
}
