import * as ExpoNetwork from 'expo-network';

import type { NetworkMonitor, NetworkState } from './types';

// Adapter over expo-network (Expo, MIT; Android and iOS).

function toState(s: ExpoNetwork.NetworkState): NetworkState {
  // `isInternetReachable` is the stronger signal; `isConnected` only says a network is attached.
  const connected = s.isInternetReachable ?? s.isConnected ?? false;
  const wifi =
    connected &&
    (s.type === ExpoNetwork.NetworkStateType.WIFI ||
      s.type === ExpoNetwork.NetworkStateType.ETHERNET);
  return { connected, wifi };
}

export const network: NetworkMonitor = {
  isSupported: () => true,

  async getNetworkState() {
    try {
      return toState(await ExpoNetwork.getNetworkStateAsync());
    } catch {
      return { connected: false, wifi: false };
    }
  },

  subscribe(listener) {
    try {
      const subscription = ExpoNetwork.addNetworkStateListener((s) => listener(toState(s)));
      return () => subscription.remove();
    } catch {
      return () => {};
    }
  },
};
