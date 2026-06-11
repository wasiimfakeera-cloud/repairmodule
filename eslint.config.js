import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**', '**/*.config.*'] },
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': 'warn',
      // module boundaries: modules may not deep-import each other's internals
      'no-restricted-imports': [
        'error',
        { patterns: ['**/modules/*/repository.js', '!./repository.js'] },
      ],
    },
  },
);
