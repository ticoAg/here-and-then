import { requireOptionalNativeModule } from 'expo';

import type { P2pTransferNativeModule } from './P2pTransfer.types';

// Null when the module is not linked (for example on a platform without an implementation).
export default requireOptionalNativeModule<P2pTransferNativeModule>('P2pTransfer');
