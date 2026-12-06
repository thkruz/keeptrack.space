import { createHostConfig } from '../../vitest.config';
import { readScopedDomTestFiles } from './scoped-dom-test-files.mjs';

export default createHostConfig([], readScopedDomTestFiles());
