// Contract of the network state capability: the upload queue waits for Wi-Fi when the user asked
// for "仅在 Wi-Fi 下上传", and everything that talks to the Worker can skip work while offline.

export type NetworkState = {
  /** The device can reach the internet. */
  connected: boolean;
  /** The connection is Wi-Fi or Ethernet (not metered mobile data). */
  wifi: boolean;
};

export interface NetworkMonitor {
  /** False when the build cannot tell; the state is then assumed connected, not Wi-Fi. */
  isSupported(): boolean;
  /** Never rejects: an unreadable state is `{ connected: false, wifi: false }`. */
  getNetworkState(): Promise<NetworkState>;
  /** Called on every change. Returns the function that stops listening. */
  subscribe(listener: (state: NetworkState) => void): () => void;
}
