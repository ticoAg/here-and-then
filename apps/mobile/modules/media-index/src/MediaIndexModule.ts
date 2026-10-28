import { requireOptionalNativeModule } from 'expo';

import type { MediaIndexNativeModule } from './MediaIndex.types';

// Null when the module is not linked (for example on a platform without an implementation).
export default requireOptionalNativeModule<MediaIndexNativeModule>('MediaIndex');
