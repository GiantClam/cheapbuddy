"""Re-open the original, isolated scripted chat scenarios, including scrollable panels."""
from pathlib import Path
import subprocess,signal,os,sys,time,shutil
root=Path(__file__).resolve().parents[2]
live=root/'test-results/entry/live'
for label,flags in [('delegation',['--director','--worker']),('review',['--context']),('extra',['--context','--extra','--worker'])]:
    if len(sys.argv)>1 and label not in sys.argv:continue
    assert not (live/'current').exists()
    log=root/'test-results/entry'/label/'layout.log'
    with log.open('w') as stream:
        proc=subprocess.Popen([sys.executable,'studio/checks/isolated-host.py','--review',*flags],
            cwd=root,stdout=stream,stderr=subprocess.STDOUT,start_new_session=True)
        tmp=None
        try:
            for _ in range(180):
                if 'Local fixtures ready' in log.read_text():break
                assert proc.poll() is None,log
                time.sleep(.25)
            else:raise RuntimeError('startup failed')
            tmp=Path((live/'current').read_text()).resolve()
            assert tmp.parent==live and tmp.name.startswith('run-')
            (tmp/'capture-scroll').touch()
            proc.send_signal(signal.SIGUSR2)
            for _ in range(1200):
                if 'Screen comparison finished' in log.read_text():break
                assert proc.poll() is None
                time.sleep(.5)
            else:raise TimeoutError(label)
            print(label,log.read_text().strip().splitlines()[-1],flush=True)
        finally:
            if proc.poll() is None:
                os.killpg(proc.pid,signal.SIGTERM)
                proc.wait(10)
            if tmp and tmp.parent==live and tmp.name.startswith('run-') and (live/'current').read_text()==str(tmp):
                shutil.rmtree(tmp)
                for f in ['current','owner.pid']:(live/f).unlink(missing_ok=True)
