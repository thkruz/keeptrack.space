import { createHostConfig } from '../../vitest.config';
import { readBunTestFiles } from './bun-test-files.mjs';

// Used only by the local dispatcher after Bun executes the selected files.
export default createHostConfig(readBunTestFiles());
