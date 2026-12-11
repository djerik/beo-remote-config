"""Run Ghidra headless on a file and export the decompilation of all functions.

Usage:
  python -I analysis/usb_ghidra.py ocx
  python -I analysis/usb_ghidra.py raw <file> <name> <base-hex> [<file-offset-hex>]

Output: vendor/work/usb/<name>_decomp.c (+ <name>_funcs.txt).
Ghidra project: vendor/tools/ghidra-projects/usb. No B&O program is run.
"""
import os, shutil, subprocess, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TOOL = os.path.join(ROOT, "vendor", "msi", "WinRoot", "Bang & Olufsen", "Beo5 Configuration Tool")
WORK = os.path.join(ROOT, "vendor", "work", "usb")
PROJ = os.path.join(ROOT, "vendor", "tools", "ghidra-projects", "usb")
SCRIPTS = os.path.join(WORK, "ghidra_scripts")
HEADLESS = os.path.join(ROOT, "vendor", "tools", "ghidra_12.2_PUBLIC", "support", "analyzeHeadless.bat")

JAVA = r'''
import ghidra.app.script.GhidraScript;
import ghidra.app.decompiler.*;
import ghidra.program.model.listing.*;
import java.io.*;

public class UsbDecompAll extends GhidraScript {
    public void run() throws Exception {
        String[] a = getScriptArgs();
        if (a.length > 2 && a[2].equals("seed")) {
            // raw ARM image: create functions at every 'push {...,lr}' that is not code yet
            ghidra.program.model.mem.Memory mem = currentProgram.getMemory();
            for (int pass = 0; pass < 3; pass++) {
                int made = 0;
                for (ghidra.program.model.mem.MemoryBlock b : mem.getBlocks()) {
                    ghidra.program.model.address.Address ad = b.getStart();
                    long n = b.getSize() / 4;
                    for (long i = 0; i < n; i++, ad = ad.add(4)) {
                        if (i == n - 1) break;
                        int w;
                        try { w = mem.getInt(ad); } catch (Exception e) { continue; }
                        if ((w & 0xffff4000) != 0xe92d4000) continue;
                        if (getInstructionAt(ad) == null) {
                            if (getInstructionContaining(ad) != null || getDataContaining(ad) != null && getDataContaining(ad).isDefined()) continue;
                            disassemble(ad);
                        }
                        if (getInstructionAt(ad) != null && getFunctionContaining(ad) == null) {
                            createFunction(ad, null); made++;
                        }
                    }
                }
                println("seed pass " + pass + " made " + made);
                analyzeChanges(currentProgram);
                if (made == 0) break;
            }
        }
        PrintWriter out = new PrintWriter(new FileWriter(a[0]));
        PrintWriter idx = new PrintWriter(new FileWriter(a[1]));
        DecompInterface d = new DecompInterface();
        d.openProgram(currentProgram);
        FunctionIterator it = currentProgram.getFunctionManager().getFunctions(true);
        while (it.hasNext()) {
            Function f = it.next();
            if (f.isThunk() || f.isExternal()) continue;
            idx.println(f.getEntryPoint() + " " + f.getName() + " " + f.getBody().getNumAddresses());
            DecompileResults r = d.decompileFunction(f, 60, monitor);
            out.println("// ===== FUNC " + f.getEntryPoint() + " " + f.getName());
            if (r != null && r.getDecompiledFunction() != null)
                out.println(r.getDecompiledFunction().getC());
            else
                out.println("// decompile failed");
        }
        out.close(); idx.close();
    }
}
'''

def main():
    os.makedirs(WORK, exist_ok=True); os.makedirs(PROJ, exist_ok=True); os.makedirs(SCRIPTS, exist_ok=True)
    with open(os.path.join(SCRIPTS, "UsbDecompAll.java"), "w") as f:
        f.write(JAVA)
    mode = sys.argv[1]
    indir = os.path.join(WORK, "in")  # analyzeHeadless.bat cannot handle '&' in the path, so work on a copy
    os.makedirs(indir, exist_ok=True)
    if mode == "ocx":
        name = "ocx"
        src = os.path.join(indir, "AtiDriverUSBBeo5.ocx")
        shutil.copyfile(os.path.join(TOOL, "AtiDriverUSBBeo5.ocx"), src)
        args = [HEADLESS, PROJ, "p_ocx", "-import", src, "-overwrite"]
    else:
        path, name, base = sys.argv[2], sys.argv[3], sys.argv[4]
        src = os.path.join(indir, name + ".bin")
        shutil.copyfile(path, src)
        path = src
        args = [HEADLESS, PROJ, "p_" + name, "-import", path, "-overwrite",
                "-processor", "ARM:LE:32:v5t", "-cspec", "default",
                "-loader", "BinaryLoader", "-loader-baseAddr", base]
        if len(sys.argv) > 5:
            args += ["-loader-fileOffset", sys.argv[5]]
    args += ["-scriptPath", SCRIPTS, "-postScript", "UsbDecompAll.java",
             os.path.join(WORK, name + "_decomp.c"), os.path.join(WORK, name + "_funcs.txt")]
    if mode != "ocx":
        args.append("seed")
    with open(os.path.join(WORK, name + "_ghidra.log"), "w") as log:
        env = dict(os.environ)
        jdks = os.path.join(ROOT, "vendor", "tools", "jdk25")  # Ghidra 12.2 needs JDK 25+; portable copy here
        if os.path.isdir(jdks):
            env["JAVA_HOME"] = os.path.join(jdks, sorted(os.listdir(jdks))[-1])
            env["PATH"] = os.path.join(env["JAVA_HOME"], "bin") + os.pathsep + env["PATH"]
        sys.exit(subprocess.call(args, stdout=log, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL, env=env))

main()
