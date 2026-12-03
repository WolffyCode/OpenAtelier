import { useSyncExternalStore } from 'react';

/** 读模型的状态，状态变了就重画。 */
export function useModelState<State>(model: {
  getState(): State;
  subscribe(listener: () => void): () => void;
}): State {
  return useSyncExternalStore(
    (listener) => model.subscribe(listener),
    () => model.getState(),
  );
}
