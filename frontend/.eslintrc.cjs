module.exports = {
  root: true,
  env: { browser: true, es2020: true },
  extends: [
    'eslint:recommended',
    'plugin:@typescript-eslint/recommended',
    'plugin:react-hooks/recommended',
  ],
  ignorePatterns: ['dist', '.eslintrc.cjs'],
  parser: '@typescript-eslint/parser',
  parserOptions: {
    ecmaVersion: 'latest',
    sourceType: 'module',
  },
  plugins: ['react-refresh'],
  rules: {
    // React Refresh - warn on non-component exports
    'react-refresh/only-export-components': [
      'warn',
      { allowConstantExport: true },
    ],
    
    // TypeScript - relaxed for existing codebase
    '@typescript-eslint/no-explicit-any': 'off', // Too many existing uses
    '@typescript-eslint/no-unused-vars': [
      'error',
      { 
        argsIgnorePattern: '^_',
        varsIgnorePattern: '^_',
        caughtErrorsIgnorePattern: '^_'
      }
    ],
    '@typescript-eslint/no-empty-function': 'off',
    '@typescript-eslint/ban-ts-comment': 'off', // Allow @ts-ignore for now
    
    // General - practical defaults
    'no-console': 'off', // Allow console.log for debugging
    'no-empty': 'off', // Allow empty catch blocks (common pattern)
    'prefer-const': 'error',
    'no-var': 'error',
    'prefer-rest-params': 'off', // Allow arguments object
    
    // React Hooks - off for now as many are intentionally incomplete
    // to avoid infinite re-render loops in existing code
    'react-hooks/exhaustive-deps': 'off',
  },
};
