param(
  [Parameter(Mandatory=$true)][string]$InputJsonPath,
  [Parameter(Mandatory=$true)][string]$OutputJsonPath
)
Add-Type -AssemblyName PresentationCore,PresentationFramework,WindowsBase

function Render-CharMask([string]$text, [string]$lang) {
  $fontName = switch ($lang) {
    'hi' { 'Nirmala UI' }
    'ko' { 'Malgun Gothic' }
    default { 'Segoe UI' }
  }
  $culture = switch ($lang) {
    'hi' { 'hi-IN' }
    'ko' { 'ko-KR' }
    'es' { 'es-ES' }
    default { 'en-US' }
  }
  $emSize = 24.0
  $tf = New-Object System.Windows.Media.Typeface($fontName)
  $ft = New-Object System.Windows.Media.FormattedText(
    $text,
    [System.Globalization.CultureInfo]::GetCultureInfo($culture),
    [System.Windows.FlowDirection]::LeftToRight,
    $tf,
    $emSize,
    [System.Windows.Media.Brushes]::Black,
    1.0
  )
  $w = [Math]::Max(8, [int][Math]::Ceiling($ft.Width) + 8)
  $h = [Math]::Max(8, [int][Math]::Ceiling($ft.Height) + 8)
  $dv = New-Object System.Windows.Media.DrawingVisual
  $dc = $dv.RenderOpen()
  $dc.DrawRectangle([System.Windows.Media.Brushes]::White, $null, (New-Object System.Windows.Rect(0,0,$w,$h)))
  $dc.DrawText($ft, (New-Object System.Windows.Point(4,4)))
  $dc.Close()
  $rtb = New-Object System.Windows.Media.Imaging.RenderTargetBitmap($w, $h, 96, 96, [System.Windows.Media.PixelFormats]::Pbgra32)
  $rtb.Render($dv)
  $pixels = New-Object byte[] ($w * $h * 4)
  $rtb.CopyPixels($pixels, $w * 4, 0)

  $minX = $w; $maxX = -1; $minY = $h; $maxY = -1
  $grid = @()
  for ($y = 0; $y -lt $h; $y++) {
    $row = New-Object bool[] $w
    for ($x = 0; $x -lt $w; $x++) {
      $idx = ($y * $w + $x) * 4
      $lum = ($pixels[$idx] + $pixels[$idx+1] + $pixels[$idx+2]) / 3.0
      $on = $lum -lt 185
      $row[$x] = $on
      if ($on) {
        if ($x -lt $minX) { $minX = $x }
        if ($x -gt $maxX) { $maxX = $x }
        if ($y -lt $minY) { $minY = $y }
        if ($y -gt $maxY) { $maxY = $y }
      }
    }
    $grid += ,$row
  }
  if ($maxX -lt $minX -or $maxY -lt $minY) { return @() }
  $rows = @()
  for ($y = $minY; $y -le $maxY; $y++) {
    $sb = New-Object System.Text.StringBuilder
    for ($x = $minX; $x -le $maxX; $x++) {
      [void]$sb.Append($(if ($grid[$y][$x]) { '1' } else { '0' }))
    }
    $rows += $sb.ToString()
  }
  return $rows
}

$items = Get-Content -Path $InputJsonPath -Raw -Encoding UTF8 | ConvertFrom-Json
$out = @()
foreach ($item in $items) {
  $rows = Render-CharMask $item.glyph $item.lang
  if ($rows.Count -gt 0) {
    $out += @{ label = $item.label; glyph = $item.glyph; rows = $rows }
  }
}
$out | ConvertTo-Json -Depth 4 -Compress | Set-Content -Path $OutputJsonPath -Encoding UTF8
