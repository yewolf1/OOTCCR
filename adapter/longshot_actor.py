"""Resolve Link’s guest actor from the verified Longshot host image."""
from functools import lru_cache
from hashlib import sha256
from pathlib import Path
import ctypes
from ctypes import wintypes
import mmap
import struct

import pefile
import psutil

GUEST_SHA = 'f77dd8d6448b4204ae2be6c91872f6a3ca4ae64fc6566e7b3ed0c3b908d98ee2'


def guest_image_check(executable):
    image = executable.parent/'data/image.bin'
    with image.open('rb') as f:
        actual = sha256()
        for block in iter(lambda: f.read(1024*1024),b''):
            actual.update(block)
    if actual.hexdigest()!=GUEST_SHA:
        raise ValueError('Unrecognized guest image; the prototype refuses to write')


def symbols(executable, patterns):
    pe=pefile.PE(str(executable),fast_load=True)
    found={name:set() for name in patterns}
    h=pe.FILE_HEADER
    if not h.PointerToSymbolTable or not h.NumberOfSymbols:
        raise ValueError('Longshot host has no readable COFF symbol table')
    with executable.open('rb') as f,mmap.mmap(f.fileno(),0,access=mmap.ACCESS_READ) as data:
        table=h.PointerToSymbolTable+18*h.NumberOfSymbols
        k=0
        while k<h.NumberOfSymbols:
            off=h.PointerToSymbolTable+18*k
            n,v,s,typ,c,aux=struct.unpack_from('<8sIhHBB',data,off)
            k+=1+aux
            if s<=0: continue
            if n.startswith(b'\0'*4):
                start=table+int.from_bytes(n[4:],'little')
                n=data[start:data.find(b'\0',start)]
            else:n=n.rstrip(b'\0')
            for key,needle in patterns.items():
                if needle in n: found[key].add(pe.sections[s-1].VirtualAddress+v)
    optional={'player','current_helper'}
    if any(len(values)>1 or (not values and key not in optional) for key,values in found.items()):
        raise ValueError(f'Host symbols not unique: {[(key,len(values)) for key,values in found.items()]}')
    return pe,{key:next(iter(values)) for key,values in found.items() if values}


@lru_cache(maxsize=4)
def resolve(executable):
    import capstone

    guest_image_check(executable)
    pe, refs=symbols(executable,{'player':b'game_core6player5ACTOR.0', 'finder':b'game_core6player9now_actor',
                                'current':b'game_core6actors8life_now',
                                'current_helper':b'game_core6actors7life_at'})
    decoder=capstone.Cs(capstone.CS_ARCH_X86,capstone.CS_MODE_64)
    decoder.detail=True
    offsets=set()
    with executable.open('rb') as f:
        f.seek(pe.get_offset_from_rva(refs['finder']))
        cache=[]
        for insn in decoder.disasm(f.read(80),refs['finder']):
            if insn.mnemonic=='call': break
            if (insn.mnemonic=='mov' and len(insn.operands)==2
                and insn.operands[0].reg==capstone.x86.X86_REG_RSI
                and insn.operands[1].type==capstone.x86.X86_OP_MEM
                and insn.operands[1].mem.base==capstone.x86.X86_REG_RIP):
                cache.append(insn.address+insn.size+insn.operands[1].mem.disp)
        for key in ('current','current_helper'):
            if key not in refs: continue
            f.seek(pe.get_offset_from_rva(refs[key]))
            offsets.update(op.mem.disp for i in decoder.disasm(f.read(850),refs[key])
                           if i.mnemonic=='lea' for op in i.operands if op.type==capstone.x86.X86_OP_MEM)
    if not {0x270,0x2b8,0x1c10}.issubset(offsets):
        raise ValueError('Host current-life getter does not match the validated guest layout')
    if len(cache)!=1 or refs.get('player',cache[0])!=cache[0]:
        raise ValueError('Could not validate a unique Link actor cache reference')
    writable=any(section.Characteristics & 0x80000000
                 and section.VirtualAddress<=cache[0]<section.VirtualAddress+section.Misc_VirtualSize-7
                 for section in pe.sections)
    if not writable: raise ValueError('Link actor cache is outside writable host data')
    return cache[0]


def actor_address(launcher_pid: int) -> int:
    import win32api
    import win32process
    from pywintypes import error as WindowsError
    from win32con import PROCESS_QUERY_INFORMATION, PROCESS_VM_READ

    games = [process for process in psutil.Process(launcher_pid).children(recursive=True)
             if process.name().casefold() == "longshot-game.exe"]
    if len(games) != 1:
        raise ValueError("La session OOTCCR ne contient pas une instance unique du jeu.")
    process = games[0]
    try:
        handle=win32api.OpenProcess(PROCESS_QUERY_INFORMATION|PROCESS_VM_READ,False,process.pid)
    except WindowsError as error:
        raise OSError(str(error)) from error
    try:
        modules=win32process.EnumProcessModules(handle)
        module=modules[0]
        executable=Path(win32process.GetModuleFileNameEx(handle,module))
        if executable.name.casefold()!='longshot-game.exe': raise ValueError('Wrong host image')
        address=module+resolve(executable)
        kernel=ctypes.WinDLL('kernel32',use_last_error=True)
        read=kernel.ReadProcessMemory
        read.argtypes=[wintypes.HANDLE,wintypes.LPCVOID,wintypes.LPVOID,ctypes.c_size_t,ctypes.POINTER(ctypes.c_size_t)]
        read.restype=wintypes.BOOL
        raw=ctypes.c_uint64(); count=ctypes.c_size_t()
        if not read(int(handle),address,ctypes.byref(raw),8,ctypes.byref(count)) or count.value!=8:
            raise ctypes.WinError(ctypes.get_last_error())
        if raw.value<0x80000000 or raw.value % 8: raise ValueError('Player pointer is unavailable')
        return raw.value
    except WindowsError as error:
        raise OSError(str(error)) from error
    finally:
        handle.Close()
