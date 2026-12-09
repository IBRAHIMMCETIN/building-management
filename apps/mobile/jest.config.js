// jest-expo (iOS on ayari) + @testing-library/react-native. Testler ag / Cognito'ya gitmez.
const path = require('node:path');

const own = (name) => path.join(__dirname, 'node_modules', name);

/** @type {import('jest').Config} */
module.exports = {
  preset: 'jest-expo',
  setupFiles: ['<rootDir>/jest.setup.ts'],
  // Windows'ta paralel worker yukunde ekran testleri (renderRouter, demo API gecikmesi) varsayilan
  // 5 sn'ye takiliyordu: test basina 20 sn. Worker sayisi cekirdeklerin yarisiyla sinirli (yerelde
  // makine kilitlenmez); CI'da 2 (GitHub runner 2-4 cekirdek). `--maxWorkers` bayragi yine onceliklidir.
  testTimeout: 20_000,
  maxWorkers: process.env.CI ? 2 : '50%',
  testMatch: ['**/src/**/*.test.ts?(x)'],
  moduleNameMapper: {
    // React tek kopya (metro.config.js ile ayni sebep): kokteki kutuphaneler de mobilin React'ini kullanir.
    '^react$': own('react'),
    '^react/(.*)$': `${own('react')}/$1`,
    '^react-dom$': own('react-dom'),
    '^react-dom/(.*)$': `${own('react-dom')}/$1`,
    '^@/(.*)$': '<rootDir>/src/$1',
    // Ortak paket (packages/shared) API'nin NodeNext cozumlemesi icin goreli importlari `.js` uzantisiyla
    // yazar (`./retention.js` -> retention.ts). Jest uzantisiz yolu .ts/.tsx/.js sirasiyla cozer.
    '^(\\.{1,2}/.*)\\.js$': '$1',
    // Derin ikon importlari (src/components/icons.ts): Jest'te CommonJS surumu.
    '^lucide-react-native/icons/(.*)$': `${path.resolve(path.dirname(require.resolve('lucide-react-native')), 'icons')}/$1.js`,
  },
  // Kok node_modules'taki Expo / RN paketleri ve ortak paket (@bm/shared, TS kaynak) derlenir.
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?|@react-native-async-storage|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|expo-router|react-navigation|@react-navigation/.*|@sentry/react-native|native-base|react-native-svg|lucide-react-native|standard-navigation|@bm/.*))',
  ],
};
