import { Placeholder } from '@/features/Placeholder';

// Placeholder for screen 19 (选择地点), shown as a modal. Owned by the poi feature (#22). It reads
// its params with `parsePoiPickParams` and answers with `resolvePickerResult` (picker-result.ts).
export default function PoiPickRoute() {
  return <Placeholder title="Pick a place" />;
}
