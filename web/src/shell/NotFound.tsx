// The fallback route for a path the app does not know.
import { NotFoundState } from './ErrorStates';

export function NotFound() {
  return <NotFoundState />;
}
