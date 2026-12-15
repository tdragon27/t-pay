import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';

// Component rendering only: native primitives are stubbed. This does not
// replace keyboard, screen-reader or screenshot checks on a physical device.
const Module = require('node:module');
const ts = require('typescript');
const { renderToStaticMarkup } = require('react-dom/server');
const originalLoad = Module._load;
const originalTsx = require.extensions['.tsx'];
const primitive = (tag: string) => ({ children }: any) => React.createElement(tag, null, children);
let UI: any;
try {
  require.extensions['.tsx'] = (module: any, filename: string) => {
    const output = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX,
    } }).outputText;
    module._compile(output, filename);
  };
  Module._load = function (request: string, parent: any, isMain: boolean) {
    if (request === 'react-native') return {
      Platform: { OS: 'web' }, StyleSheet: { create: (value: any) => value, hairlineWidth: 1 },
      View: primitive('div'), Text: primitive('span'), ScrollView: primitive('section'), KeyboardAvoidingView: primitive('div'),
      TextInput: ({ accessibilityLabel, secureTextEntry, value }: any) => React.createElement('input', { 'aria-label': accessibilityLabel, type: secureTextEntry ? 'password' : 'text', defaultValue: value }),
    };
    if (request === 'react-native-safe-area-context') return { SafeAreaView: primitive('main') };
    if (request === '@expo/vector-icons') return { Ionicons: () => null };
    if (request === '@/components/ui/Input') return originalLoad.call(this, path.resolve(__dirname, '../components/ui/Input.tsx'), parent, isMain);
    if (request === '@/components/ui/Button') return { Button: ({ label }: any) => React.createElement('button', null, label) };
    if (request === '@/components/ui/PressScale') return { PressScale: ({ children, accessibilityLabel }: any) => React.createElement('button', { 'aria-label': accessibilityLabel }, children) };
    if (request === '@/constants/theme') return originalLoad.call(this, path.resolve(__dirname, '../constants/theme.ts'), parent, isMain);
    return originalLoad.call(this, request, parent, isMain);
  };
  UI = require('../components/wallet/RecoveryUI');
} finally {
  Module._load = originalLoad;
  if (originalTsx) require.extensions['.tsx'] = originalTsx; else delete require.extensions['.tsx'];
}

test('hidden recovery word component never renders its secret text', () => {
  const html = renderToStaticMarkup(React.createElement(UI.RecoveryWords, { words: ['fixture-secret'], visible: false }));
  assert.equal(html.includes('fixture-secret'), false); assert.ok(html.includes('------'));
});
test('privacy curtain removes sensitive children rather than covering them with transparent decoration', () => {
  const html = renderToStaticMarkup(React.createElement(UI.RecoveryScreen, {
    title: 'Recovery', covered: true, onBack: () => undefined, onResume: () => undefined,
  }, React.createElement('p', null, 'fixture-sensitive-content')));
  assert.equal(html.includes('fixture-sensitive-content'), false); assert.ok(html.includes('Continue privately'));
});
test('recovery input is masked by default and has an accessible reveal control', () => {
  const html = renderToStaticMarkup(React.createElement(UI.SecretInput, { label: 'Word 3', value: '', onChangeText: () => undefined }));
  assert.ok(html.includes('type="password"')); assert.ok(html.includes('aria-label="Word 3"')); assert.ok(html.includes('Show Word 3'));
});
test('browser warning explains ephemeral credentials before generation', () => {
  const html = renderToStaticMarkup(React.createElement(UI.BrowserWalletNotice));
  assert.ok(html.includes('reloads or closes')); assert.ok(html.includes('test assets only'));
});
