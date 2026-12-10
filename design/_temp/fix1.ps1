$ErrorActionPreference = 'Stop'
$src = 'C:\Users\tohir\Documents\WEBSITE\RUMAH TAHFIDZ APP\design\_temp\document.json'
$j = Get-Content -Raw $src -Encoding utf8 | ConvertFrom-Json

function Col([double]$r, [double]$g, [double]$b) { [ordered]@{ r = $r; g = $g; b = $b; a = 1.0 } }
function Solid([double]$r, [double]$g, [double]$b) {
  [pscustomobject][ordered]@{ type = 'solid'; color = (Col $r $g $b); opacity = 1.0; visible = $true; blend = 'normal' }
}
function Layout([double]$gap, [double[]]$padding, [string]$mode = 'horizontal', [string]$mainAlign = 'min', [string]$crossAlign = 'min') {
  [pscustomobject][ordered]@{
    mode = $mode; wrap = $false; gap = $gap; cross_gap = 10.0; padding = $padding
    main_align = $mainAlign; cross_align = $crossAlign; content_align = 'auto'
    grid_columns = 2; grid_rows = 2; column_tracks = @(); row_tracks = @()
    strokes_included = $true; reverse_z = $false
  }
}
function ChildLayout([string]$sh = 'fill', [string]$sv = 'hug') {
  [pscustomobject][ordered]@{
    sizing_h = $sh; sizing_v = $sv; absolute = $false
    min_w = $null; max_w = $null; min_h = $null; max_h = $null
    grid_column = $null; grid_row = $null; grid_column_span = 0; grid_row_span = 0
  }
}
function TextStyle([string]$style, [double]$size) {
  [pscustomobject][ordered]@{
    font_family = 'Inter'; font_style = $style; font_size = $size
    line_height = [pscustomobject][ordered]@{ unit = 'auto' }
    letter_spacing = [pscustomobject][ordered]@{ unit = 'percent'; value = 0.0 }
    decoration = 'none'; case = 'original'; fills = $null; link = $null
  }
}

$INK   = Solid 0.12156863 0.16078432 0.2
$SLATE = Solid 0.32156864 0.3764706 0.42745098
$GREEN = Solid 0.023529412 0.37254903 0.27450982
$NAVFILL = Solid 0.9254902 0.99215686 0.9607843
$WHITE = Solid 1 1 1

# ---------------------------------------------------------------------------
# 1. Sidebar: item aktif kembali ke "Mengaji (Ummi)" (kondisi tertinggal dari
#    percobaan yang belum selesai: label "Hafalan" sempat dibuat aktif).
# ---------------------------------------------------------------------------
$j.nodes.'906'.fills = @($WHITE)
$j.nodes.'908'.style = (TextStyle 'Regular' 14.0)
$j.nodes.'908'.fills = @($SLATE)
$j.nodes.'907'.strokes = @($SLATE)

$j.nodes.'903'.fills = @($NAVFILL)
$j.nodes.'905'.style = (TextStyle 'SemiBold' 14.0)
$j.nodes.'905'.fills = @($GREEN)
$j.nodes.'904'.strokes = @($GREEN)

# ---------------------------------------------------------------------------
# 2. Toolbar: lebar dijumlahkan tepat 1128 (280 + 160 + 140 + 200 + 3 x 8).
#    Sebelumnya 954 + (tiga celah 8) = 978 sehingga tanggal meluber 150 px.
# ---------------------------------------------------------------------------
$j.nodes.'955'.width = 280.0
$j.nodes.'957'.width = 160.0
$j.nodes.'959'.width = 140.0
$j.nodes.'961'.width = 200.0
$j.nodes.'960'.width = 76.0
$j.nodes.'960'.transform = @(1.0, 0.0, 0.0, 1.0, 13.0, 13.5)
$j.nodes.'962'.width = 174.0
$j.nodes.'962'.transform = @(1.0, 0.0, 0.0, 1.0, 13.0, 13.5)

# ---------------------------------------------------------------------------
# 3. Form setoran: dua kolom (Santri/Tanggal | Level/Halaman/Nilai/Hasil),
#    catatan + tombol aksi selebar kartu. Tinggi 407 -> 383.
# ---------------------------------------------------------------------------
$j.nodes.'963'.height = 383.0
$j.nodes.'967'.width = 536.0
$j.nodes.'976'.width = 536.0
$j.nodes.'985'.width = 536.0
foreach ($id in '968', '972', '977', '981', '986', '990') { $j.nodes.$id.width = 536.0 }
foreach ($id in '970', '974', '979', '983', '988', '992') { $j.nodes.$id.width = 536.0 }
$j.nodes.'963'.children = @(964, 967, 976, 985, 994, 998, 1052)
$j.nodes.'994'.width = 1094.0
$j.nodes.'994'.transform = @(1.0, 0.0, 0.0, 1.0, 17.0, 137.0)
$j.nodes.'998'.transform = @(1.0, 0.0, 0.0, 1.0, 17.0, 210.0)

$kolomKanan = [pscustomobject][ordered]@{
  id = 1052; name = 'Kolom kanan'; type = 'frame'; parent = 963
  children = @(1053, 1061)
  transform = @(1.0, 0.0, 0.0, 1.0, 548.0, 0.0); width = 536.0; height = 137.0
  fills = @($WHITE)
  layout = (Layout 14.0 @(0, 0, 0, 0) 'vertical' 'min' 'min')
  child_layout = (ChildLayout 'fill' 'hug')
  clip = $true
}
$j.nodes | Add-Member -NotePropertyName '1052' -NotePropertyValue $kolomKanan

# ---------------------------------------------------------------------------
# 4. Tabel setoran: kolom berlebar tetap (Tanggal 140 | Santri 220 | Level 120 |
#    Halaman 180 | Nilai 100 | Hasil 120 | Pengajar 120) supaya badge
#    "Lanjut/Ulang" tidak menempel pada nominal nilai/halaman.
# ---------------------------------------------------------------------------
$j.nodes.'1005'.width = 140.0; $j.nodes.'1005'.transform = @(1.0, 0.0, 0.0, 1.0, 14.0, 10.0)
$j.nodes.'1006'.width = 220.0; $j.nodes.'1006'.transform = @(1.0, 0.0, 0.0, 1.0, 154.0, 10.0)
$j.nodes.'1007'.width = 120.0; $j.nodes.'1007'.transform = @(1.0, 0.0, 0.0, 1.0, 374.0, 10.0)
$j.nodes.'1008'.width = 180.0; $j.nodes.'1008'.transform = @(1.0, 0.0, 0.0, 1.0, 494.0, 10.0)
$j.nodes.'1009'.width = 100.0; $j.nodes.'1009'.transform = @(1.0, 0.0, 0.0, 1.0, 674.0, 10.0)
$j.nodes.'1010'.width = 120.0; $j.nodes.'1010'.transform = @(1.0, 0.0, 0.0, 1.0, 774.0, 10.0)
$j.nodes.'1011'.width = 120.0; $j.nodes.'1011'.transform = @(1.0, 0.0, 0.0, 1.0, 894.0, 10.0)
