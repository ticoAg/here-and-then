import { requireOptionalNativeModule } from 'expo';

import type { TrackRecorderNativeModule } from './TrackRecorder.types';

// Null when the module is not linked (for example on a platform without an implementation).
export default requireOptionalNativeModule<TrackRecorderNativeModule>('TrackRecorder');
