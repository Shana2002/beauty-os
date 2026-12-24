export const colors = {
  plum: '#211923',
  gold: '#c4a47c',
  ivory: '#f8f6f2',
  rose: '#c9a6a0',
  muted: '#685e59',
  border: '#e7e1da',
  outline: '#d6ccc1',
  accent: '#765432',
  highlight: '#f4eadb',
}

export const fonts = [
  {
    fontFamily: 'Inter',
    fontDefinitions: [
      { path: require('../../packages/shared/assets/fonts/Inter-Regular.otf'), weight: 400 },
      { path: require('../../packages/shared/assets/fonts/Inter-SemiBold.otf'), weight: 600 },
    ],
  },
  {
    fontFamily: 'Manrope',
    fontDefinitions: [
      { path: require('../../packages/shared/assets/fonts/Manrope-Medium.ttf'), weight: 500 },
      { path: require('../../packages/shared/assets/fonts/Manrope-Bold.ttf'), weight: 700 },
    ],
  },
]
