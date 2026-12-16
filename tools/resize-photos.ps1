# Resizes the deck photos planned by extract_xlsx.py --photos (tools/.media/plan.json)
# into photos/*.jpg: longest side 1600 px, JPEG quality 72, EXIF rotation applied.
param([int]$MaxSide = 1600, [long]$Quality = 72)
Add-Type -AssemblyName System.Drawing
$root = Split-Path -Parent $PSScriptRoot
$media = Join-Path $root "tools/.media"
$plan = Get-Content (Join-Path $media "plan.json") -Raw | ConvertFrom-Json
$codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq "image/jpeg" }
$params = New-Object System.Drawing.Imaging.EncoderParameters 1
$params.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), $Quality
foreach ($p in $plan) {
  $src = [System.Drawing.Image]::FromFile((Join-Path $media $p.src))
  if ($src.PropertyIdList -contains 0x0112) {
    switch ([int]$src.GetPropertyItem(0x0112).Value[0]) {
      3 { $src.RotateFlip("Rotate180FlipNone") } 6 { $src.RotateFlip("Rotate90FlipNone") } 8 { $src.RotateFlip("Rotate270FlipNone") }
    }
  }
  $scale = [Math]::Min(1.0, $MaxSide / [Math]::Max($src.Width, $src.Height))
  $w = [int]($src.Width * $scale); $h = [int]($src.Height * $scale)
  $bmp = New-Object System.Drawing.Bitmap $w, $h
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = "HighQualityBicubic"; $g.SmoothingMode = "HighQuality"; $g.PixelOffsetMode = "HighQuality"
  $g.Clear([System.Drawing.Color]::White)
  $g.DrawImage($src, 0, 0, $w, $h)
  $bmp.Save((Join-Path $root $p.dst), $codec, $params)
  $g.Dispose(); $bmp.Dispose(); $src.Dispose()
}
"resized $($plan.Count) photos"
