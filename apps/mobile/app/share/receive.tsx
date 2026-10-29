import { ReceiveScreen } from '@/features/share';

/**
 * The receiver's progress (#33): downloading, retry, cancel, and the ending. The joined session
 * is held by the share feature's store, so the `sessionId` param is only informative.
 */
export default function ShareReceiveRoute() {
  return <ReceiveScreen />;
}
