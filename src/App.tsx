import { Sidebar } from './app/Sidebar';
import { Workspace } from './app/Workspace';
import { ModalHost } from './app/ModalHost';
import { useNavigation } from './app/useNavigation';
import { useVaultLifecycle, AttachmentSync } from './app/useVaultLifecycle';

export default function App() {
  const navigation = useNavigation();
  useVaultLifecycle(navigation.isOnline);
  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {navigation.leftSidebarOpen && <Sidebar navigation={navigation} />}
      <AttachmentSync online={navigation.isOnline} />
      <Workspace navigation={navigation} />
      <ModalHost navigation={navigation} />
    </div>
  );
}
