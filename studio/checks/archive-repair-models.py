"""Optional local rebuild dependencies, pinned by hashes measured in the repair.
No prepared model cache is needed to replay or verify the saved browser frames.
"""
from pathlib import Path
import runpy
globals().update(runpy.run_path(str(Path(__file__).with_name('archive-repair.py'))))
def setup(package,target,requirements):
    subprocess.run([package,'-B','-m','pip','install','--no-cache-dir','--disable-pip-version-check','--target',work/target,'--only-binary=:all:','--no-deps',*requirements.split()],check=True)
def download(path,url,digest256):
    f=work/path
    if not f.exists():
        f.parent.mkdir(parents=True,exist_ok=True)
        part=f.with_suffix(f.suffix+'.part')
        subprocess.run(['curl','-q','--proto','=https','--proto-redir','=https','-fsSL','--retry','2','--max-time','300','--max-filesize','360000000','-o',part,url],check=True)
        assert digest(part)==digest256
        part.replace(f)
    assert digest(f)==digest256
if 'T002' in sys.argv:
    py=os.environ.get('VOICE_PY',str(Path.home()/'.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python'))
    setup(py,'python-voice','attrs==26.1.0 cffi==2.1.1 cloudpickle==3.1.3 dlinfo==2.0.0 espeakng-loader==0.2.4 flatbuffers==26.12.11 joblib==1.6.0 kokoro-onnx==0.7.0 numpy==2.6.0 onnxruntime==1.32.0 packaging==26.4 phonemizer==3.6.0 protobuf==7.37.1 pycparser==3.12 soundfile==0.14.0 typing-extensions==4.16.0')
    prefix='https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/'
    for file,sha256 in [('kokoro-v1.0.onnx','7d5df8ecf7d4b1878015a32686053fd0eebe2bc377234608764cc0ef3636a6c5'),('voices-v1.0.bin','bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d')]:
        download('core/tts/'+file,prefix+file,sha256)
if 'T006' in sys.argv:
    setup('python3','python','brotli==1.2.1 coloredlogs==15.0.2 flatbuffers==26.12.11 fonttools==4.60.2 humanfriendly==10.1 mpmath==1.4.1 onnxruntime==1.19.2 packaging==26.3 protobuf==6.33.6 scipy==1.13.1 sympy==1.14.0')
    download('.rembg/models/u2net_human_seg/u2net_human_seg.onnx','https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2net_human_seg.onnx','01eb6a29a5c4d8edb30b56adad9bb3a2a0535338e480724a213e0acfd2d1c73c')
