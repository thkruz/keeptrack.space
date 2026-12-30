import { errorManagerInstance } from '../errorManager';

/**
 * This is not a standard function. It is used in development for formatting template literals.
 * example: html\`\<div>example\</div>\`
 */
export const html = (strings: TemplateStringsArray, ...placeholders: string[]) => {
  for (const placeholder of placeholders) {
    if (typeof placeholder !== 'string') {
      errorManagerInstance.error(new Error('Invalid input'), 'html');
    }
  }

  return String.raw(strings, ...placeholders);
};
