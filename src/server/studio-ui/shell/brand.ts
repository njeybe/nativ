// Approved Runner artwork: wordmark from assets/brand/nativ-dark.svg, app icon from studio/public/mark.svg.
// Inlined as strings so the page loads no files; ids are dropped because the page carries two Runners.

const RUNNER_PATH =
  'M8 10C42 25 70 0 109 0C139 0 150 11 143 31C161 13 183 6 203 6C227 6 244 17 250 30' +
  'C215 24 181 37 156 56C188 60 230 84 254 56C251 75 237 108 224 146' +
  'C245 140 262 149 263 164C237 178 188 187 148 185L173 111C179 93 173 80 158 80' +
  'C142 80 133 92 125 112L107 160C93 171 66 164 44 154C33 168 15 178 4 173' +
  'C0 153 23 106 37 104C44 103 56 114 70 120L97 39C64 42 30 57 8 10Z';

const LETTER_A =
  'M0 95C0 39 29 1 72 1C94 1 108 10 116 26L119 6C139 6 159 5 177 0V182H118L116 162' +
  'C105 179 88 187 67 187C26 187 0 154 0 95ZM63 95C63 124 72 137 88 137' +
  'C106 137 116 120 116 95C116 66 107 51 90 51C73 51 63 65 63 95Z';

const LETTER_T =
  'M0 6H24V-27Q56 -28 85 -47V6H131L126 53H85V111C85 129 92 136 106 136' +
  'C115 136 124 134 132 129L128 177C116 183 103 187 87 187C45 187 24 168 24 129V53H0Z';

const LETTER_I =
  'M0 6H61V182H0ZM-3 -39C-3 -56 11 -69 33 -69C54 -69 65 -58 65 -41C65 -23 51 -10 29 -10' +
  'C8 -10 -3 -21 -3 -39Z';

const LETTER_V =
  'M0 6H66L90 122C107 77 116 42 118 6C141 7 162 5 181 0C175 65 149 131 116 182H52Z';

const MARK_PATH =
  'M8 10C42 25 70 0 109 0C139 0 150 11 143 31C160 12 184 3 205 3C230 3 247 14 253 28' +
  'C211 21 175 36 145 58C180 62 225 95 255 59C249 80 236 111 224 146' +
  'C245 140 262 149 263 164C237 178 188 187 148 185L171 115C178 95 172 85 156 85' +
  'C141 85 132 94 125 112L107 160C93 171 66 164 44 154C34 168 15 178 4 173' +
  'C0 153 23 106 37 104C43 103 56 115 70 120L97 39C64 42 30 57 8 10Z';

// Wordmark in the approved layout. Its fill follows the CSS colour: Sun on dark, Ink on light.
export const wordmarkSvg = [
  '<svg class="wordmark" viewBox="-4 -73 920 264" fill="currentColor" role="img"',
  ' aria-label="nativ" focusable="false">',
  '<path d="' + RUNNER_PATH + '"/>',
  '<ellipse cx="208.5" cy="48.25" rx="7.15" ry="13.35" transform="rotate(18.5 208.5 48.25)"/>',
  '<ellipse cx="232" cy="48.25" rx="7.15" ry="13.35" transform="rotate(18.5 232 48.25)"/>',
  '<g transform="translate(61.78068 0) skewX(-18.75)">',
  '<path fill-rule="evenodd" transform="translate(254 0)" d="' + LETTER_A + '"/>',
  '<path fill-rule="evenodd" transform="translate(444 0)" d="' + LETTER_T + '"/>',
  '<path fill-rule="evenodd" transform="translate(591 0)" d="' + LETTER_I + '"/>',
  '<path fill-rule="evenodd" transform="translate(668 0)" d="' + LETTER_V + '"/>',
  '</g>',
  '</svg>',
].join('');

// Small app icon from studio/public/mark.svg: Ink Runner on a Sun tile. Shared by the favicon and the rail.
export const markSvg = [
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512" fill="#171417"',
  ' role="img" aria-label="nativ app icon">',
  '<rect width="512" height="512" rx="120" fill="#FFCE20"/>',
  '<g transform="translate(256 256) scale(1.6192307692307693) translate(-133 -93)">',
  '<path d="' + MARK_PATH + '"/>',
  '<ellipse cx="199.5" cy="50" rx="9.8" ry="16" transform="rotate(17 199.5 50)"/>',
  '<ellipse cx="231.5" cy="50" rx="9.8" ry="16" transform="rotate(17 231.5 50)"/>',
  '</g>',
  '</svg>',
].join('');
