/**
 * The logging facade a plugin sees: the host's logger and error reporter narrowed to its logging members, so the
 * public type is not the `ErrorManager` class.
 */
import { type ErrorManager, errorManagerInstance as hostErrorManager } from '@app/engine/utils/errorManager';

/** Logging and error reporting members of the host logger. */
export type PluginLogger = Pick<ErrorManager, 'debug' | 'error' | 'info' | 'log' | 'reportEvent' | 'setLogLevel' | 'warn' | 'warnToast'>;

/** The app's logger and error reporter. It is the host instance, typed on its logging members only. */
export const errorManagerInstance: PluginLogger = hostErrorManager;
