// Pictogrammers Material Design Icons, pin and pin-outline (Apache-2.0).
const paths = [
  'M16,12V4H17V2H7V4H8V12L6,14V16H11.2V22H12.8V16H18V14L16,12M8.8,14L10,12.8V4H14V12.8L15.2,14H8.8Z',
  'M16,12V4H17V2H7V4H8V12L6,14V16H11.2V22H12.8V16H18V14L16,12Z'
];

export const pinIcon = pinned => `<svg class="pin-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[+Boolean(pinned)]}"></path></svg>`;
