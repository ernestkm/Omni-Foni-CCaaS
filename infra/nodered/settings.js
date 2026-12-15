module.exports = {
  uiHost: '0.0.0.0',
  uiPort: process.env.PORT || 1880,
  flowFile: 'flows.json',
  functionExternalModules: true,
  editorTheme: {
    projects: { enabled: false },
  },
};
