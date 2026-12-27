import {afterEach} from 'vitest';
import {cleanup} from '@testing-library/react';

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

(globalThis as {ResizeObserver?: unknown}).ResizeObserver = ResizeObserverStub;

// jsdom has no layout engine; give elements a deterministic drawing area.
Object.defineProperty(HTMLElement.prototype, 'clientWidth', {configurable: true, get() { return 900; }});
Object.defineProperty(HTMLElement.prototype, 'clientHeight', {configurable: true, get() { return 500; }});

if (typeof HTMLDialogElement !== 'undefined') {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true, value(this: HTMLDialogElement) { this.open = true; }
  });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true, value(this: HTMLDialogElement) {
      this.open = false;
      this.dispatchEvent(new Event('close'));
    }
  });
}

window.scrollTo = (() => {}) as typeof window.scrollTo;
URL.createObjectURL = () => 'blob:mock';
URL.revokeObjectURL = () => {};

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  history.replaceState(null, '', '/');
  document.body.className = '';
});
