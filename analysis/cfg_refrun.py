"""Produce reference "Beo5Cfg" binaries with B&O's own serializer (Beo5ConfigToolBL.dll).

Only the managed serializer is executed (ConfigSerializer.SerializeXML, called by reflection from
32-bit Windows PowerShell). Beo5CT.exe, the .ocx and the driver installer are never started, and
nothing touches the network or a device.

    python -I analysis/cfg_refrun.py default          # XMLFileDefault.xml -> ref_beo5_default.bin / ref_beo6_default.bin
    python -I analysis/cfg_refrun.py irtest           # default + a zone with one button per IR protocol -> ref_beo5_irtest.bin
    python -I analysis/cfg_refrun.py run <user.xml> <out.bin> [--t9]

Work files live in vendor/work/cfg (git-ignored). The original program directory is never written
to: the files the serializer needs are copied to vendor/work/cfg/tool first, because the tool logs
and writes temp bitmaps next to itself.
"""
import os
import shutil
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TOOL_SRC = os.path.join(ROOT, "vendor", "msi", "WinRoot", "Bang & Olufsen", "Beo5 Configuration Tool")
WORK = os.path.join(ROOT, "vendor", "work", "cfg")
TOOL = os.path.join(WORK, "tool")
PS32 = r"C:\Windows\SysWOW64\WindowsPowerShell\v1.0\powershell.exe"

SKIP = {"Fonts", "Help", "Images.exe", "Beo5Driver", "Firmware", "ThirdParties", "AtiDriverUSBBeo5.ocx"}
FONTS = ["font_beo5_beofont_0100_03ff.xml", "font_t9_beofont_007e_03ff.xml",
         "font_beo5_beofont_cyr.xml", "font_t9_beofont_cyr.xml"]

PS1 = r'''
param([string]$Tool, [string]$UserXml, [string]$Out, [switch]$T9)
$ErrorActionPreference = 'Stop'
[Environment]::CurrentDirectory = $Tool
$common = [Reflection.Assembly]::LoadFrom((Join-Path $Tool 'Common.dll'))
$bl     = [Reflection.Assembly]::LoadFrom((Join-Path $Tool 'Beo5ConfigToolBL.dll'))
$ctp = $common.GetType('Beo5_Config_Tool.ConfigToolCommonParameters')
$ctp.GetField('stStartupPath').SetValue($null, $Tool)
# Log.Write targets Path.Combine(startup, "\debug.htm") = the drive root; switch logging off.
$ctp.GetField('bAddDebugToFile').SetValue($null, $false)
# Fonts and WifiSetup.xml are looked up via System.Windows.Forms.Application.StartupPath.
Add-Type -AssemblyName System.Windows.Forms
$f = [System.Windows.Forms.Application].GetField('startupPath', [Reflection.BindingFlags]'Static,NonPublic')
$f.SetValue($null, $Tool)
$sp = $common.GetType('Beo5_Config_Tool.ScreenPositions')
$null = $sp.GetMethod('InitializeAllScreenPositions').Invoke($null, @())
$spt = $common.GetType('Beo5_Config_Tool.ScreenPositionsType')
$kind = if ($T9) { 'T9' } else { 'Beo5' }
$sp.GetProperty('CurrentScreenPositionType').SetValue($null, $spt.GetField($kind).GetValue($null), $null)
$def = New-Object System.Xml.XmlDocument
if ($T9) { $def.Load((Join-Path $Tool 'ConfigurationDefaultT9.xml')) } else { $def.Load((Join-Path $Tool 'ConfigurationDefault.xml')) }
$usr = New-Object System.Xml.XmlDocument
$usr.Load($UserXml)
$csT = $bl.GetType('Beo5_Config_Tool.Serializer.ConfigSerializer')
$cs = [Activator]::CreateInstance($csT, @([bool]$T9))
$csT.GetField('arrRemoveAttribute').SetValue($null, (New-Object System.Collections.ArrayList))
$m = $csT.GetMethod('SerializeXML', [Reflection.BindingFlags]'Instance,NonPublic,Public')
try {
  [object[]]$a = @($def.PSObject.BaseObject, $usr.PSObject.BaseObject, [string]$Out)
  $null = $m.Invoke($cs, $a)
  "RESULT: serialize OK"
} catch {
  "RESULT: EXCEPTION"
  $e = $_.Exception
  while ($e) { $e.GetType().FullName + ': ' + $e.Message; $e.StackTrace; $e = $e.InnerException }
}
if (Test-Path $Out) { "RESULT: wrote " + (Get-Item $Out).Length + " bytes to $Out" }
'''

# One button per protocol. The third-party strings are copied verbatim from ThirdParties\Home Automation\*.xml.
IR_TEST = [
    ("F0", "F0:TV:TV"),
    ("LF0", "L_F0:RADIO:CD"),
    ("F1", "F1:LIGHT:U_3:LIGHT"),
    ("Delay", None),
    ("NEC", "NEC:GlobalManual=1#IRSEQUENCE=NEC#BITS=1110001101111000111001000010011111011000001#ALTBIT=#MARKFLANK=538#SPACEFLANK=571#SPACE2FLANK=1708#PRESIGNALHI=8980#PRESIGNALLO=4531#Pause1=68980#Pause2=38980#Carrier=38#REPEATSIGNAL=0#Comment=NEC 42bits=E378E427D800"),
    ("RC5", "RC5:GlobalManual=1#CODE=51#ADDRESS=30#Carrier=36#Pause1=89825#Pause2=89825#Comment=Philips RC5: Go To"),
    ("RC5ext", "RC5:GlobalManual=1#CODE=94#ADDRESS=27#Carrier=38#Pause1=89825#Pause2=89825#Comment=x"),
    ("BITSTREAM", "UNKNOWN:GlobalManual=1#IRSEQUENCE=BITSTREAM#BITS=10001000001000010100#ALTBIT=10001000001000010100#MARKFLANK=2260#SPACEFLANK=2286#SPACE2FLANK=0#PRESIGNALHI=20580#PRESIGNALLO=6884#Pause1=9144#Pause2=9144#Carrier=40#REPEATSIGNAL=#AltSigWhenRepeat=1#Comment=UNKNOWN 20bits=88214/D:88214"),
    ("RAW", "RAW:GlobalManual=1#ListOfFlanks=$0374,$03B8,$0700,$03B8,$0378,$0740,$071C,$0740,$071C#IRSEQUENCE=RAW#Carrier=39#Pause1=38420#Pause2=38420#Comment=RAW FlankList:9 flanks#REPEATSIGNAL=1#ALTListOfFlanks=$0374,$03B8,$0700,$03B8,$0378,$0740,$071C,$0740,$071C#"),
    ("Macro", "F0:TV:TV+F0:TV:CIFFER_1+F0:TV:CIFFER_2"),
]


def xml_escape(s):
    return s.replace("&", "&amp;").replace('"', "&quot;").replace("<", "&lt;")


def make_irtest_xml(path):
    src = open(os.path.join(TOOL, "XMLFileDefault.xml"), encoding="utf-8-sig").read()
    cells = [(r, c) for r in (1, 2, 3, 4) for c in (0, 1, 2)]
    items = []
    for i, (name, ir) in enumerate(IR_TEST):
        r, c = cells[i]
        attr = 'stIRDelayTimer="1500"' if ir is None else 'stIR="%s"' % xml_escape(ir)
        items.append('      <source_item stName="zones\\Test\\Src\\%s" stCaption="%s" stMenuCaption="%s" stLeave="rel 1" %s '
                     'nPage="1" nX="%d" nY="%d" nWidth="213" nHeight="25" nRowFinal="%d" nColumnFinal="%d" />'
                     % (name, name, name, attr, 213 * c, 20 + 25 * (r - 1), r, c))
    zone = ('    <zone stName="zones\\Test" stCaption="Test" stScreenType="0" stMenuCaption="Test" nPage="1" nX="0" nY="95" '
            'nWidth="213" nHeight="25" nRowFinal="4" nColumnFinal="0">\n'
            '     <source stName="zones\\Test\\Src" stCaption="Src\u00e6\u0142" stMenuCaption="Src" stSourceType="video" stIR="F0:TV:TV" '
            'nPage="1" nX="0" nY="20" nWidth="213" nHeight="25" nRowFinal="1" nColumnFinal="0">\n'
            + "\n".join(items) + "\n     </source>\n    </zone>\n")
    marker = "</zones>"
    i = src.index(marker)
    open(path, "w", encoding="utf-8").write(src[:i] + zone + "  " + src[i:])


def prepare():
    os.makedirs(WORK, exist_ok=True)
    if not os.path.isdir(TOOL):
        os.makedirs(TOOL)
        for name in os.listdir(TOOL_SRC):
            if name in SKIP:
                continue
            s = os.path.join(TOOL_SRC, name)
            (shutil.copytree if os.path.isdir(s) else shutil.copy2)(s, os.path.join(TOOL, name))
        os.makedirs(os.path.join(TOOL, "Fonts"))
        for f in FONTS:
            shutil.copy2(os.path.join(TOOL_SRC, "Fonts", f), os.path.join(TOOL, "Fonts", f))
    ps1 = os.path.join(WORK, "refrun.ps1")
    open(ps1, "w", encoding="ascii").write(PS1)
    return ps1


def run(user_xml, out, t9=False):
    ps1 = prepare()
    if os.path.exists(out):
        os.remove(out)
    cmd = [PS32, "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", ps1, "-Tool", TOOL,
           "-UserXml", os.path.abspath(user_xml), "-Out", os.path.abspath(out)]
    if t9:
        cmd.append("-T9")
    p = subprocess.run(cmd, capture_output=True, text=True)
    lines = (p.stdout + p.stderr).splitlines()
    keep = False
    for line in lines:
        keep = keep or line.startswith("RESULT")
        if keep:
            print(line[:300])
    return os.path.exists(out)


def main():
    a = sys.argv[1:]
    if not a:
        print(__doc__)
        return 2
    prepare()
    if a[0] == "default":
        d = os.path.join(TOOL, "XMLFileDefault.xml")
        run(d, os.path.join(WORK, "ref_beo5_default.bin"))
        run(d, os.path.join(WORK, "ref_beo6_default.bin"), t9=True)
    elif a[0] == "irtest":
        x = os.path.join(WORK, "irtest.xml")
        make_irtest_xml(x)
        run(x, os.path.join(WORK, "ref_beo5_irtest.bin"))
        run(x, os.path.join(WORK, "ref_beo6_irtest.bin"), t9=True)
    elif a[0] == "run":
        run(a[1], a[2], t9="--t9" in a)
    return 0


if __name__ == "__main__":
    sys.exit(main())
