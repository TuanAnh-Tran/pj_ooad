const glyphs = {
  dashboard:'▦', households:'⌂', residents:'♙', activity:'◴', vehicles:'▱', fees:'▤', periods:'▣', utility:'ϟ',
  payments:'⊞', receipts:'▧', stats:'▥', users:'♙', notifications:'♧', profile:'◉', search:'⌕', add:'+', dot:'●',
  menu:'☰', close:'×', expand:'›', prev:'‹', next:'›', download:'↓', cash:'₫', bolt:'ϟ', check:'✓',
  alarm:'◷', settings:'⚙', logout:'↪', edit:'✎', eye:'◉', filter:'≡', calendar:'▣'
};
export const icon = (name, extra = '') => '<span aria-hidden="true" class="icon ' + extra + '">' + (glyphs[name] || '·') + '</span>';
