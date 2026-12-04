import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**/*', 'node_modules/**/*', 'anivexa-api/**/*', 'src/**/*', '*.ts', '*.js', '*.mjs'],
  },
  {
    ...firebaseRulesPlugin.configs['flat/recommended'],
    files: ['firestore.rules', 'DRAFT_firestore.rules'],
  },
];
