import { resolveSenderName } from '@hereandthen/core';

import { getAccount } from '@/features/account/account-store';
import { useSettings } from '@/features/sources/settings-store';
import { createFakeP2PTransport, p2p, type P2PTransport } from '@/platform/p2p';

// The transport the share screens use: `p2p` (the native module, or the fake when
// `EXPO_PUBLIC_P2P_FAKE=1`), unless the S6 tool switched on its demo mode, which runs both roles
// against an in-memory fake with 100 photos so the tool can be tried on one phone.

let demo: P2PTransport | null = null;

/** The transport to use now. Stores take it when a session starts and keep it until it ends. */
export function transport(): P2PTransport {
  return demo ?? p2p;
}

export function isDemoTransport(): boolean {
  return demo !== null;
}

/** S6 demo mode: a fake that joins quickly and offers `items` photos to a receiver. */
export function setDemoTransport(on: boolean, items = 100): void {
  demo = on
    ? createFakeP2PTransport({ speed: 0.25, receiveItems: items, joinDelayMs: 2000 })
    : null;
}

/** The name the other phone sees (decision 3 of 7.5): account name, else nickname, else device model. */
export async function currentSenderName(): Promise<string> {
  const caps = await transport().capabilities();
  return resolveSenderName({
    accountName: getAccount().user?.name,
    nickname: useSettings.getState().p2pNickname,
    deviceModel: caps.deviceName,
  });
}
