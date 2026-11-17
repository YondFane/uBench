param([int]$TargetProcessId, [string]$Destination, [switch]$SelfTest)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System;
using System.Collections.Generic;
using System.Text;
using System.Runtime.InteropServices;
public class WindowCapture {
    [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] public struct Point { public int X, Y; public Point(int x, int y) { X=x; Y=y; } }
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out Rect r);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint processId);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint from, uint to, bool attach);
    [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
    public static bool Raise(IntPtr h) {
        uint ignored;
        uint foregroundThread=GetWindowThreadProcessId(GetForegroundWindow(),out ignored);
        uint currentThread=GetCurrentThreadId();
        bool attached=foregroundThread!=0 && foregroundThread!=currentThread && AttachThreadInput(currentThread,foregroundThread,true);
        try { BringWindowToTop(h); return SetForegroundWindow(h); }
        finally { if(attached) AttachThreadInput(currentThread,foregroundThread,false); }
    }

    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
    [DllImport("user32.dll", SetLastError=true)] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int height, uint flags);
    [DllImport("user32.dll", EntryPoint="GetWindowLongPtrW")] public static extern IntPtr GetWindowLongPtr(IntPtr h, int index);
    [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint flags);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
    public delegate bool WindowCallback(IntPtr h, IntPtr param);
    [DllImport("user32.dll")] public static extern bool EnumWindows(WindowCallback callback, IntPtr param);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder text, int size);
    public static string Title(IntPtr h) { var text=new StringBuilder(1024); GetWindowText(h,text,text.Capacity); return text.ToString(); }
    public static IntPtr[] OwnedWindows(uint pid) {
        var result=new List<IntPtr>();
        EnumWindows((h,param)=>{ uint owner; GetWindowThreadProcessId(h,out owner); if(owner==pid) result.Add(h); return true; }, IntPtr.Zero);
        return result.ToArray();
    }
}
'@
function Test-ClientContent($Image) {
    $tested = 0
    $nonblack = 0
    $minimum = 255
    $maximum = 0
    $stepX = [Math]::Max(4, [int]($Image.Width / 80))
    $stepY = [Math]::Max(4, [int]($Image.Height / 60))
    # A successful PrintWindow can contain only a title bar and a black WebView.
    # PrintWindow 返回成功时，仍可能只有标题栏，WebView 客户区全黑。
    for ($y = 64; $y -lt $Image.Height - 8; $y += $stepY) {
        for ($x = 8; $x -lt $Image.Width - 8; $x += $stepX) {
            $pixel = $Image.GetPixel($x, $y)
            $tested++
            $intensity = [Math]::Max($pixel.R, [Math]::Max($pixel.G, $pixel.B))
            $minimum = [Math]::Min($minimum, $intensity)
            $maximum = [Math]::Max($maximum, $intensity)
            if ($intensity -gt 8) { $nonblack++ }
        }
    }
    return @{ testedSamples=$tested; nonblackSamples=$nonblack; intensityRange=($maximum - $minimum); hasContent=($tested -gt 0 -and $maximum - $minimum -ge 8 -and $nonblack -ge [Math]::Max(8, $tested * 0.005)) }
}
if ($SelfTest) {
    $image = [System.Drawing.Bitmap]::new(640, 420)
    $graphics = [System.Drawing.Graphics]::FromImage($image)
    try {
        $graphics.Clear([System.Drawing.Color]::Black)
        $graphics.FillRectangle([System.Drawing.Brushes]::Gray, 0, 0, 640, 32)
        $titleOnly = Test-ClientContent $image
        if ($titleOnly.hasContent) { throw 'Title-bar-only capture was accepted' }
        $graphics.FillRectangle([System.Drawing.Brushes]::DarkGray, 20, 80, 300, 250)
        $client = Test-ClientContent $image
        if (!$client.hasContent) { throw 'Visible client content was rejected' }
        $graphics.Clear([System.Drawing.Color]::White)
        if ((Test-ClientContent $image).hasContent) { throw 'Uniform empty client content was accepted' }
        $headSha = if ($env:PR_HEAD_SHA) { $env:PR_HEAD_SHA } else { (& git rev-parse HEAD).Trim() }
        @{ passed=$true; sourceHeadSHA=$headSha; testedMergeSHA=(& git rev-parse HEAD).Trim(); platform='Windows'; architecture=[System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString(); scope='Synthetic pixel validator cases only; no native application acceptance'; titleBarOnlyRejected=$true; clientContentAccepted=$true; uniformClientRejected=$true } | ConvertTo-Json -Depth 4
    } finally { $graphics.Dispose(); $image.Dispose() }
    return
}
[void][WindowCapture]::SetProcessDPIAware()
$application = Get-Process -Id $TargetProcessId
$windowDeadline = [DateTime]::UtcNow.AddSeconds(30)
$handle = [IntPtr]::Zero
$discovery = @()
$resizedWindow = $false
do {
    $application.Refresh()
    if ($application.HasExited) { throw 'Native QA exited before window capture' }
    $handle = [IntPtr]::Zero
    $discovery = @()
    foreach ($candidate in [WindowCapture]::OwnedWindows([uint32]$TargetProcessId)) {
        $title = [WindowCapture]::Title($candidate)
        $readyRect = [WindowCapture+Rect]::new()
        [void][WindowCapture]::GetWindowRect($candidate, [ref]$readyRect)
        $discovery += @{ handle=$candidate.ToInt64(); title=$title; visible=[WindowCapture]::IsWindowVisible($candidate); width=($readyRect.Right - $readyRect.Left); height=($readyRect.Bottom - $readyRect.Top) }
        if ($title -ne 'uTerm Shared State QA') { continue }
        $owner = [uint32]0
        [void][WindowCapture]::GetWindowThreadProcessId($candidate, [ref]$owner)
        if ($owner -ne $TargetProcessId) { throw 'Native QA window ownership changed' }
        [void][WindowCapture]::ShowWindow($candidate, 9)
        [void][WindowCapture]::GetWindowRect($candidate, [ref]$readyRect)
        if (($readyRect.Right - $readyRect.Left) -lt 600 -or ($readyRect.Bottom - $readyRect.Top) -lt 400) {
            # Resize only the titled, owned QA window; hidden utility HWNDs are never capture targets.
            # 仅调整有准确标题且属于 QA 的窗口，隐藏的辅助 HWND 绝不作为截图目标。
            if ([WindowCapture]::SetWindowPos($candidate, [IntPtr]::Zero, 100, 100, 960, 620, 0x54)) { $resizedWindow = $true }
        }
        if ([WindowCapture]::GetWindowRect($candidate, [ref]$readyRect) -and ($readyRect.Right - $readyRect.Left) -ge 600 -and ($readyRect.Bottom - $readyRect.Top) -ge 400) { $handle=$candidate; break }
    }
    if ($handle -ne [IntPtr]::Zero) { break }
    # Restoration and WebView startup can temporarily expose a tiny native window.
    # 窗口恢复及 WebView 启动期间，原生窗口尺寸可能暂时很小。
    Start-Sleep -Milliseconds 100
} while ([DateTime]::UtcNow -lt $windowDeadline)
@{ processId=$TargetProcessId; windows=$discovery } | ConvertTo-Json -Depth 4 | Set-Content -Encoding UTF8 ($Destination + '.window-discovery.json')
if ($handle -eq [IntPtr]::Zero -or ($readyRect.Right - $readyRect.Left) -lt 600 -or ($readyRect.Bottom - $readyRect.Top) -lt 400) { throw 'No restored native QA window with valid dimensions' }
$topmost = ([WindowCapture]::GetWindowLongPtr($handle, -20).ToInt64() -band 8) -ne 0
$attempts = @()
$accepted = $false
try {
    for ($attempt = 1; $attempt -le 5; $attempt++) {
        $application.Refresh()
        if ($application.HasExited) { throw 'Native QA exited during window capture' }
        $owner = [uint32]0
        [void][WindowCapture]::GetWindowThreadProcessId($handle, [ref]$owner)
        if ($owner -ne $TargetProcessId) { throw 'Native QA window ownership changed' }
        # Raise only the owned QA window and restore thread attachment after foreground activation.
        # 仅置顶所属 QA 窗口，激活前台后恢复线程连接。
        [void][WindowCapture]::ShowWindow($handle, 9)
        if (![WindowCapture]::SetWindowPos($handle, [IntPtr]::new(-1), 0, 0, 0, 0, 0x43)) { throw 'Cannot raise the native QA window' }
        $foregroundAccepted = [WindowCapture]::Raise($handle)
        Start-Sleep -Milliseconds (250 + 100 * $attempt)
        $rect = [WindowCapture+Rect]::new()
        if (![WindowCapture]::GetWindowRect($handle, [ref]$rect)) { throw 'GetWindowRect failed' }
        $width = $rect.Right - $rect.Left
        $height = $rect.Bottom - $rect.Top
        if ($width -lt 600 -or $height -lt 400) { throw 'Invalid native QA window dimensions' }
        $unobstructed = $true
        $samples = @()
        foreach ($fraction in @(@(0.5,0.5), @(0.25,0.25), @(0.75,0.25), @(0.25,0.75), @(0.75,0.75))) {
            $point = [WindowCapture+Point]::new([int]($rect.Left + $width * $fraction[0]), [int]($rect.Top + $height * $fraction[1]))
            $visibleRoot = [WindowCapture]::GetAncestor([WindowCapture]::WindowFromPoint($point), 3)
            $samples += @{ x=$point.X; y=$point.Y; visibleRoot=$visibleRoot.ToInt64() }
            if ($visibleRoot -ne $handle) { $unobstructed = $false }
        }
        $image = [System.Drawing.Bitmap]::new($width, $height)
        $graphics = [System.Drawing.Graphics]::FromImage($image)
        try {
            $dc = $graphics.GetHdc()
            try { $printed = [WindowCapture]::PrintWindow($handle, $dc, 2) }
            finally { $graphics.ReleaseHdc($dc) }
            $method = 'Win32 PrintWindow PW_RENDERFULLCONTENT on owned QA HWND'
            $clientContent = Test-ClientContent $image
            if (!$printed -or !$clientContent.hasContent) {
                if ($printed) { $image.Save($Destination + ".capture-attempt-$attempt-rejected.png", [System.Drawing.Imaging.ImageFormat]::Png) }
                if ($unobstructed) {
                    $graphics.CopyFromScreen($rect.Left, $rect.Top, 0, 0, $image.Size)
                    $method = 'CopyFromScreen with sampled occlusion checks'
                    foreach ($sample in $samples) {
                        $point = [WindowCapture+Point]::new($sample.x, $sample.y)
                        if ([WindowCapture]::GetAncestor([WindowCapture]::WindowFromPoint($point), 3) -ne $handle) { $unobstructed=$false }
                    }
                    $clientContent = Test-ClientContent $image
                    $printed = $unobstructed -and $clientContent.hasContent
                } else { $printed=$false }
            }
            $attempts += @{ attempt=$attempt; foregroundAccepted=$foregroundAccepted; unobstructed=$unobstructed; method=$method; clientContent=$clientContent }
            if (!$printed -or !$clientContent.hasContent) { continue }
            $image.Save($Destination, [System.Drawing.Imaging.ImageFormat]::Png)
            $accepted = $true
            break
        } finally { $graphics.Dispose(); $image.Dispose() }
    }
    @{ accepted=$accepted; processId=$TargetProcessId; handle=$handle.ToInt64(); title=[WindowCapture]::Title($handle); method=$method; width=$width; height=$height; unobstructed=$unobstructed; samples=$samples; clientContent=$clientContent; attempts=$attempts; resizedInvalidQAWindow=$resizedWindow } | ConvertTo-Json -Depth 6 | Set-Content -Encoding UTF8 ($Destination + '.capture.json')
    if (!$accepted) { throw 'Native QA capture has no visible client content after five owned-window attempts' }
} finally {
    if (!$topmost) { [void][WindowCapture]::SetWindowPos($handle, [IntPtr]::new(-2), 0, 0, 0, 0, 0x13) }
}
