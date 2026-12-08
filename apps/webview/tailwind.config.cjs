/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        surface: 'var(--vscode-editor-background, #0f1117)',
        panel: 'var(--vscode-sideBar-background, #161922)',
        border: 'var(--vscode-panel-border, #262b38)',
        fg: 'var(--vscode-editor-foreground, #e5e7eb)',
        muted: 'var(--vscode-descriptionForeground, #9ca3af)',
        accent: 'var(--vscode-button-background, #0a66c2)',
        accentHover: 'var(--vscode-button-hoverBackground, #004182)',
      },
    },
  },
  plugins: [],
};
