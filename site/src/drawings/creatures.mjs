// The pixel creatures on the cards. Every # is one square of a 16 by 12 grid.
const SHAPES = {
  scout: [
    '   ##      ##   ',
    '    ##    ##    ',
    '   ##########   ',
    '  ############  ',
    ' ############## ',
    ' ####  ##  #### ',
    ' ####  ##  #### ',
    ' ############## ',
    '## ########## ##',
    '## ########## ##',
    '   ###    ###   ',
    '  ###      ###  ',
  ],
  beetle: [
    '       ##       ',
    '     ######     ',
    '   ##########   ',
    '  ############  ',
    ' ############## ',
    '  ###  ##  ###  ',
    '  ###  ##  ###  ',
    '  ############  ',
    '################',
    ' ############## ',
    '  ##  ####  ##  ',
    ' ##   #  #   ## ',
  ],
  cat: [
    '  ##        ##  ',
    '  ####    ####  ',
    '  ############  ',
    '  ############  ',
    ' ############## ',
    ' ###  ####  ### ',
    ' ###  ####  ### ',
    ' ############## ',
    '  ############  ',
    '    ########    ',
    '   ###    ###   ',
    '  ##        ##  ',
  ],
  ghost: [
    '     ######     ',
    '   ##########   ',
    '  ############  ',
    ' ############## ',
    ' ############## ',
    '##  ##    ##  ##',
    '##  ##    ##  ##',
    '##            ##',
    ' ############## ',
    ' ############## ',
    ' ##  ##  ##  ## ',
    ' ##  ##  ##  ## ',
  ],
  mouse: [
    '   ###    ###   ',
    '  #####  #####  ',
    ' ############## ',
    '################',
    '################',
    '##  ##    ##  ##',
    '##  ##    ##  ##',
    ' ############## ',
    '  ############  ',
    '   ##########   ',
    '    ##    ##    ',
    '  ####    ####  ',
  ],
  crab: [
    ' ##          ## ',
    '  ##        ##  ',
    '   ##########   ',
    '  ############  ',
    '################',
    '#####  ##  #####',
    '#####  ##  #####',
    '  ############  ',
    '   ##########   ',
    '   ## #### ##   ',
    '  ##  #  #  ##  ',
    ' ##          ## ',
  ],
};
const WITH_VISOR = ['ghost', 'mouse'];
const EYES = 'M4 5h2v2H4zm6 0h2v2h-2z';

export function creature(name, x, y, width) {
  const shape = SHAPES[name];
  const filled = (row, column) => shape[row]?.[column] === '#';
  const squares = (test) => shape.flatMap((line, row) => [...line].map((_, column) =>
    (filled(row, column) && test(row, column) ? `M${column} ${row}h1v1h-1z` : ''))).join('');
  const body = squares(() => true);
  const lightFromAbove = squares((row, column) => row < 6 && !filled(row - 1, column));
  const shadeBelow = squares((row, column) => row > 6 && !filled(row + 1, column));
  const face = WITH_VISOR.includes(name)
    ? `<path fill="#151320" d="M2 5h12v3H2z"/><path fill="currentColor" d="${EYES}"/>`
    : `<path fill="currentColor" d="M3 5h10v2H3z"/><path fill="#110f17" d="${EYES}"/>`;
  return `<svg x="${x}" y="${y}" width="${width}" height="${width * 0.75}" viewBox="0 0 16 12" shape-rendering="crispEdges">
  <path fill="currentColor" d="${body}"/>
  <path fill="#fff" opacity=".32" d="${lightFromAbove}"/>
  <path opacity=".24" d="${shadeBelow}"/>
  ${face}
</svg>`;
}
