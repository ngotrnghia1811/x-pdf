-- WHY: own the general review styles without the handbook cards and source-id rules.
local BREAK = pandoc.RawInline('latex', '\\allowbreak{}')

local function code_words(el)
  local parts = {}
  for word in el.text:gmatch('%S+%s*') do table.insert(parts, word) end
  if #parts < 2 then return nil end
  parts[1] = (el.text:match('^%s+') or '') .. parts[1]
  local out = {}
  for i, word in ipairs(parts) do
    if i > 1 then table.insert(out, BREAK) end
    table.insert(out, pandoc.Code(word, el.attr))
  end
  return out
end

local function green_label(item)
  local block = item[1]
  if not block or (block.t ~= 'Plain' and block.t ~= 'Para') then return item end
  local inlines, label, rest = block.content, {}, {}
  local first = inlines[1]
  if not first then return item end
  if first.t == 'Strong' and not pandoc.utils.stringify(first):match('^%[') then
    if #inlines == 1 and #item == 1 then return item end
    label = { first }
    for i = 2, #inlines do table.insert(rest, inlines[i]) end
  else
    local stop = nil
    for i = 1, math.min(#inlines, 14) do
      local el = inlines[i]
      if el.t == 'Str' and el.text:sub(-1) == ':' then stop = i; break end
    end
    if not stop then return item end
    for i = 1, stop - 1 do table.insert(label, inlines[i]) end
    local text = inlines[stop].text:sub(1, -2)
    if text ~= '' then table.insert(label, pandoc.Str(text)) end
    table.insert(rest, pandoc.Str(':'))
    for i = stop + 1, #inlines do table.insert(rest, inlines[i]) end
    if #rest == 1 and #item == 1 then return item end
  end
  local text, words = pandoc.utils.stringify(label), 0
  for _ in text:gmatch('%S+') do words = words + 1 end
  if text == '' or words > 8 or (utf8.len(text) or #text) > 60 then return item end
  local out = { pandoc.RawInline('latex', '{\\color{reviewgreen}\\bfseries ') }
  for _, el in ipairs(label) do table.insert(out, el) end
  table.insert(out, pandoc.RawInline('latex', '}'))
  for _, el in ipairs(rest) do table.insert(out, el) end
  block.content = out
  item[1] = block
  return item
end

local function green_list(el)
  for i, item in ipairs(el.content) do el.content[i] = green_label(item) end
  return el
end

local function blue_math(el)
  return pandoc.Math(el.mathtype, '\\color{reviewblue} ' .. el.text)
end

-- WHY: headings also become PDF bookmarks. Keep color commands out of their text.
local review = {
  traverse = 'topdown', BulletList = green_list, OrderedList = green_list, Math = blue_math,
  Para = function(el) return el:walk({ Code = code_words }) end,
  Plain = function(el) return el:walk({ Code = code_words }) end,
  Header = function(el) return el:walk({ Code = code_words }), false end,
}

local function break_path(text, make)
  local parts, cur = {}, ''
  local chars = {}
  for _, cp in utf8.codes(text) do table.insert(chars, utf8.char(cp)) end
  for i, ch in ipairs(chars) do
    cur = cur .. ch
    if ch:match('[/%.%-_%?&=#]') and i < #chars and chars[i + 1] ~= '/' then
      table.insert(parts, cur); cur = ''
    end
  end
  if cur ~= '' then table.insert(parts, cur) end
  local out = {}
  for i, part in ipairs(parts) do
    if i > 1 then table.insert(out, BREAK) end
    local letters = {}
    for _, cp in utf8.codes(part) do table.insert(letters, utf8.char(cp)) end
    if #letters <= 12 then table.insert(out, make(part))
    else
      local piece = ''
      for j, ch in ipairs(letters) do
        piece = piece .. ch
        if j % 6 == 0 and j < #letters then
          table.insert(out, make(piece))
          table.insert(out, pandoc.RawInline('latex', '\\penalty200{}'))
          piece = ''
        end
      end
      if piece ~= '' then table.insert(out, make(piece)) end
    end
  end
  return out
end

local path_filter = {
  Str = function(el)
    if #el.text >= 20 and el.text:find('/', 1, true) then
      return break_path(el.text, pandoc.Str)
    end
    if el.text:find('][', 1, true) then
      local out, start = {}, 1
      for pos in el.text:gmatch('()%]%[') do
        table.insert(out, pandoc.Str(el.text:sub(start, pos)))
        table.insert(out, BREAK)
        start = pos + 1
      end
      table.insert(out, pandoc.Str(el.text:sub(start)))
      return out
    end
  end,
  Code = function(el)
    if #el.text >= 20 and el.text:find('/', 1, true) then
      return break_path(el.text, function(text) return pandoc.Code(text, el.attr) end)
    end
    if #el.text < 12 then return nil end
    local out, cur, prev = {}, '', ''
    local function flush()
      if cur == '' then return end
      if #out > 0 then table.insert(out, BREAK) end
      table.insert(out, pandoc.Code(cur, el.attr)); cur = ''
    end
    for _, cp in utf8.codes(el.text) do
      local ch = utf8.char(cp)
      if prev:match('^%l$') and ch:match('^%u$') then flush() end
      cur = cur .. ch
      if ch:match('^[_%.,%(:=%-]$') then flush() end
      prev = ch
    end
    flush()
    return out
  end,
}

local function table_style(el)
  local latex = pandoc.write(pandoc.Pandoc({el}), 'latex')
  latex = latex:gsub('(\\begin{minipage})%[b%]', '%1[t]')
  local body_start = 0
  for _, cmd in ipairs({'endhead', 'endfirsthead', 'endfoot', 'endlastfoot'}) do
    local _, pos = latex:find('\\' .. cmd .. '\n', 1, true)
    if pos and pos > body_start then body_start = pos end
  end
  local body_end = latex:find('\n\\end{longtable}', 1, true) or (#latex + 1)
  if body_start > 0 and body_end > body_start then
    local body = latex:sub(body_start + 1, body_end)
    body = body:gsub('(\\\\)([ \t]*\n)', '%1\\arrayrulecolor{gray!40}\\hline%2')
    latex = latex:sub(1, body_start) .. body .. '\\arrayrulecolor{black}' .. latex:sub(body_end + 1)
  end
  return pandoc.RawBlock('latex', latex)
end

local handbook = {
  Para = function(el) return el:walk(path_filter) end,
  Plain = function(el) return el:walk(path_filter) end,
  Table = table_style,
  CodeBlock = function(el)
    for line in (el.text .. '\n'):gmatch('([^\n]*)\n') do
      if (utf8.len(line) or #line) > 100 then
        return {pandoc.RawBlock('latex', '{\\footnotesize'), el, pandoc.RawBlock('latex', '}')}
      end
    end
  end,
  Code = function(el)
    return pandoc.Code(el.text:gsub('%-', '\u{2010}'), el.attr)
  end,
}

return { review, handbook }
