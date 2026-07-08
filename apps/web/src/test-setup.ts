import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

// Unmount React trees after each test so subsequent renders in the same file
// do not accumulate duplicate elements in the jsdom document.
afterEach(() => {
  cleanup();
});
