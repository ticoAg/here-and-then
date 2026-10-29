import { SenderSessionScreen } from '@/features/share';

/**
 * The live sender session (#33): QR, session code, 等待对方加入, join approval, progress and
 * 结束会话. The session itself lives in the share feature's store.
 */
export default function ShareSessionRoute() {
  return <SenderSessionScreen />;
}
