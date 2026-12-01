Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.IO;
using System.Text;
using System.Threading.Tasks;
public static class MaintenanceJob {
  [StructLayout(LayoutKind.Sequential)] struct Basic {
    public long PerProcessTime, PerJobTime; public uint Flags;
    public UIntPtr MinWorkingSet, MaxWorkingSet; public uint ActiveProcesses;
    public UIntPtr Affinity; public uint Priority, Scheduling;
  }
  [StructLayout(LayoutKind.Sequential)] struct Io { public ulong ReadOps, WriteOps, OtherOps, ReadBytes, WriteBytes, OtherBytes; }
  [StructLayout(LayoutKind.Sequential)] struct Extended { public Basic Basic; public Io Io; public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory; }
  [StructLayout(LayoutKind.Sequential)] struct Cpu { public uint Flags, Rate; }
  [DllImport("kernel32.dll", SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr attributes, string name);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job, int kind, IntPtr info, uint size);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
  [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr handle);
  static void Set<T>(IntPtr job, int kind, T value) where T : struct {
    int size=Marshal.SizeOf(typeof(T)); IntPtr ptr=Marshal.AllocHGlobal(size);
    try { Marshal.StructureToPtr(value,ptr,false); if(!SetInformationJobObject(job,kind,ptr,(uint)size)) throw new Win32Exception(); }
    finally { Marshal.FreeHGlobal(ptr); }
  }
  public static IntPtr Create(uint megabytes, uint percent, uint processes) {
    IntPtr job=CreateJobObject(IntPtr.Zero,null); if(job==IntPtr.Zero) throw new Win32Exception();
    try {
      var value=new Extended(); value.Basic.Flags=0x2000|0x400|0x8;
      value.Basic.ActiveProcesses=processes; value.JobMemory=new UIntPtr((ulong)megabytes*1024*1024);
      Set(job,9,value); Set(job,15,new Cpu { Flags=0x1|0x4, Rate=percent*100 }); return job;
    } catch { CloseHandle(job); throw; }
  }
  public static void Attach(IntPtr job, IntPtr process) { if(!AssignProcessToJobObject(job,process)) throw new Win32Exception(); }
  public static Task Capture(StreamReader input, string file) {
    return Task.Run(async () => {
      var buffer=new char[4096]; long bytes=0;
      using(var output=new StreamWriter(file,false,new UTF8Encoding(false))) {
        int count;
        while((count=await input.ReadAsync(buffer,0,buffer.Length))>0) {
          bytes+=Encoding.UTF8.GetByteCount(buffer,0,count);
          if(bytes>4194304) throw new IOException("Updater output exceeds its limit.");
          await output.WriteAsync(buffer,0,count);
          await output.FlushAsync();
        }
      }
    });
  }
}
'@
