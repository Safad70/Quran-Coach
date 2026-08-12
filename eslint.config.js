import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'

// Deliberately small: tsc --strict already carries most of the load. The one
// rule set that earns its keep here is react-hooks — this codebase leans on
// precise dependency arrays and ref mirrors (see useLiveFollow), and a missing
// dep is exactly the intermittent, device-only bug class that burned the
// project before (see the mic-denied comment in useLiveFollow.start).
export default tseslint.config(
  { ignores: ['dist/', 'node_modules/', '.wrangler/', '.tmp-test/', 'spike/'] },
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
      // An underscore prefix is the project's "deliberately unused" marker
      // (e.g. MockTranscriber's _audio parameter).
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
)
