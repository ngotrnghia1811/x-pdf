// WHY: keep an owned copy of the weekly review look. No handbook files are needed at run time.
export const MARKDOWN_HEADER = String.raw`
\usepackage{longtable,booktabs,array,calc,colortbl,fancyvrb,mdframed,titlesec,etoolbox}
\definecolor{shadecolor}{RGB}{245,245,245}
\definecolor{sectioncolor}{RGB}{30,60,90}
\definecolor{linkcolor}{RGB}{40,70,110}
\definecolor{quoteborder}{RGB}{130,120,105}
\definecolor{quotebg}{RGB}{250,248,245}
\AtBeginEnvironment{longtable}{\renewcommand{\arraystretch}{1.15}\setlength{\extrarowheight}{2pt}}
\usepackage{amsmath,amssymb}
\usepackage[colorlinks=true,linkcolor=linkcolor,urlcolor=linkcolor,citecolor=linkcolor]{hyperref}
\setlength{\emergencystretch}{8em}
\surroundwithmdframed[linecolor=quoteborder,linewidth=2pt,leftmargin=12pt,rightmargin=0pt,innerleftmargin=8pt,innerrightmargin=6pt,innertopmargin=6pt,innerbottommargin=6pt,backgroundcolor=quotebg,skipabove=10pt,skipbelow=10pt,nobreak=false]{quote}
\usepackage{fvextra}
\DefineVerbatimEnvironment{Highlighting}{Verbatim}{commandchars=\\\{\},breaklines,breakanywhere,fontsize=\fontsize{6}{7.2}\selectfont}
\DefineVerbatimEnvironment{verbatim}{Verbatim}{breaklines,breakanywhere,fontsize=\fontsize{6}{7.2}\selectfont}
\let\drtexttt\texttt
\renewcommand{\texttt}[1]{{\setlength{\fboxsep}{0.6pt}\colorbox{reviewcodebg}{\fontsize{7}{8.4}\selectfont\color{reviewcodefg}\drtexttt{#1}}}}
\tolerance=9999
\newfontfamily\drheadfont[BoldFont=Arial Unicode MS,BoldFeatures={FakeBold=4}]{Arial Unicode MS}
\definecolor{reviewred}{RGB}{200,0,0}
\titleformat{\section}{\color{reviewred}\drheadfont\Huge\bfseries}{\thesection}{1em}{}[\vspace{-0.3em}{\color{reviewred}\titlerule[1pt]}]
\titleformat{\subsection}{\color{reviewred}\drheadfont\Large\bfseries}{\thesubsection}{1em}{}
\titleformat{\subsubsection}{\color{reviewred}\drheadfont\normalsize\bfseries}{\thesubsubsection}{1em}{}
\definecolor{reviewgreen}{RGB}{0,120,40}
\definecolor{reviewblue}{RGB}{0,70,200}
\definecolor{reviewcodefg}{RGB}{255,120,0}
\definecolor{reviewcodebg}{RGB}{225,225,225}
\newfontfamily\drfallbackfont{Arial Unicode MS}
\XeTeXinterchartokenstate=1
\newXeTeXintercharclass\drFallbackClass
` + [[0x2016, 0x2016], [0x226a, 0x226b], [0x2329, 0x232a], [0x3000, 0x303f], [0x3400, 0x4dbf], [0x4e00, 0x9fff], [0xff00, 0xffef]]
  .map(([lo, hi]) => `\\count255="${lo!.toString(16).toUpperCase()}\\loop\\XeTeXcharclass\\count255=\\drFallbackClass\\ifnum\\count255<"${hi!.toString(16).toUpperCase()}\\advance\\count255 by 1\\repeat`).join("\n") + String.raw`
\XeTeXinterchartoks 0 \drFallbackClass={\begingroup\drfallbackfont}
\XeTeXinterchartoks 4095 \drFallbackClass={\begingroup\drfallbackfont}
\XeTeXinterchartoks \drFallbackClass 0={\endgroup}
\XeTeXinterchartoks \drFallbackClass 4095={\endgroup}
`
