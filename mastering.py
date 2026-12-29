"""Exact-length 24-bit exports that keep the written orchestral dynamics."""
from pathlib import Path
import re
import subprocess
import wave
import imageio_ffmpeg
import numpy as np


def measure_file(path):
    """Measure integrated loudness, range and oversampled peak, including codec changes."""
    result = subprocess.run(
        [imageio_ffmpeg.get_ffmpeg_exe(), '-hide_banner', '-nostats', '-i', str(path),
         '-af', 'ebur128=peak=true:framelog=verbose', '-f', 'null', '-'],
        check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    stats = result.stderr.decode(errors='replace').rsplit('Summary:', 1)[-1]
    def value(key, units):
        m = re.search(r'\b'+key+r':\s+(-?\d+(?:\.\d+)?|-inf) '+units, stats)
        if not m:
            raise RuntimeError('No loudness summary for '+str(path))
        return float(m[1])
    return {'lufs': value('I','LUFS'), 'range_lu': value('LRA','LU'),
            'true_peak_db': value('Peak','dBFS')}


def _guard(y, rate, limit, release):
    """Round off only excess peaks with linked stereo gain, preserving all other frames."""
    hop = max(1,round(.0005 * rate))
    starts = np.arange(0,len(y),hop)
    peaks = np.maximum.reduceat(np.max(np.abs(y),axis=1),starts)
    if peaks.max()<=limit:
        return
    desired = np.maximum(0., 1-limit/np.maximum(peaks,limit))
    envelope = np.zeros(len(desired)+1)
    # Hold through each block, with cosine ramps into the attack and out of the release.
    np.maximum(envelope[:-1],desired,out=envelope[:-1])
    np.maximum(envelope[1:],desired,out=envelope[1:])
    for count,backward in [(round(rate*.003/hop),True),(round(rate*release/hop),False)]:
        for i in range(1,min(count,len(desired))):
            value = .5 + .5*np.cos(i*np.pi/count)
            if backward:
                np.maximum(envelope[:-(i+1)],desired[i:]*value,out=envelope[:-(i+1)])
            else:
                np.maximum(envelope[i+1:],desired[:-i]*value,out=envelope[i+1:])
    for j in range(0,len(y),rate*4):
        chunk = y[j:j+rate*4]
        gain = 1-np.interp(np.arange(j,j+len(chunk))/hop,np.arange(len(envelope)),envelope)
        chunk *= gain[:,None]


def prepare_master(audio, rate, *, duration=None, gain_db=0., ceiling_db=-1.5,
                   fade_in=.005, fade_out=.015, peak_release=None):
    """Set one stereo gain for the entire piece. The ceiling is a sample peak.

    Clip the render padding at duration, in seconds. A gain request above
    the available headroom lowers the whole take. No automatic compression,
    gain riding or long tail fades are applied. Setting peak_release in
    seconds selects a short, stereo-linked peak guard instead of lowering
    the whole performance. Confirm the encoded true peak with measure_file.
    """
    if (type(rate) is not int or not 8000 <= rate <= 384000 or
            not isinstance(audio, np.ndarray) or audio.ndim != 2 or
            audio.shape[1]!=2 or audio.dtype.kind != 'f' or not len(audio)):
        raise ValueError('Expected finite stereo floating-point audio and an integer sample rate')
    if duration is not None and (not np.isfinite(duration) or duration<=0):
        raise ValueError('Use a positive finite duration in seconds')
    n = len(audio) if duration is None else round(duration*rate)
    if not 1<=n<=len(audio):
        raise ValueError('Duration must fit the mix')
    if (not -90<=gain_db<=60 or not -60<=ceiling_db<=0 or
            not np.isfinite([fade_in,fade_out]).all() or min(fade_in,fade_out)<0):
        raise ValueError('Invalid master gain, ceiling or fades')
    y = audio[:n].astype('f',copy=True)
    if not np.isfinite(y).all():
        raise ValueError('Nonfinite audio')
    for view, seconds in [(y,fade_in), (y[::-1],fade_out)]:
        size = min(round(seconds*rate),n//2)
        if size:
            view[:size] *= np.sin(np.linspace(0., np.pi*.5,size))[:,None]**2
    peak = float(np.max(np.abs(y)))
    if peak==0:
        raise ValueError('No audible events')
    limit = 10**(ceiling_db/20)
    if peak_release is None:
        y *= min(10**(gain_db/20), limit/peak)
    else:
        if not .005<=peak_release<=.25:
            raise ValueError('Peak release time must be 5–250 milliseconds')
        y *= 10**(gain_db/20)
        if not np.isfinite(y).all():
            raise ValueError('Master gain exceeded the available floating-point range')
        _guard(y,rate,limit,peak_release)
    return y


def export_master(base, audio, rate, title, credits, *, encode=True, mp3_rate=None, **controls):
    """Write a credited PCM master and optional 320 kbps MP3. Return file paths.

    When converting sample rates, round the MP3 input length to the nearest
    frame. The WAV always stays at its native rate. Actual playback lengths
    also depend on the decoder's handling of MP3 padding.
    """
    from rooms import tag_wave
    if mp3_rate is not None and (type(mp3_rate) is not int or mp3_rate not in (32000,44100,48000)):
        raise ValueError('Use an MP3 rate of 32000, 44100 or 48000 Hz')
    y = prepare_master(audio,rate,**controls)
    wav = Path(str(base)+'.wav')
    with wave.open(str(wav),'wb') as stream:
        stream.setparams((2,3,rate,0,'NONE',''))
        for start in range(0,len(y),131072):
            x = y[start:start+131072]
            data = np.rint(x*8388607.).astype('<i4').view('u1').reshape(-1,4)
            stream.writeframes(data[:,:3].tobytes())
    tag_wave(wav,title,credits)
    files = [wav]
    if encode:
        mp3 = Path(str(base)+'.mp3')
        filters = []
        if mp3_rate is not None and mp3_rate != rate:
            frames = round(len(y) * mp3_rate / rate)
            filters = ['-af',f'aresample={mp3_rate}:filter_size=64,atrim=end_sample={frames}']
        subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(),'-v','error','-y','-i',str(wav),
                        '-map','0:a:0',*filters,'-metadata','title='+title,'-metadata','comment='+credits,
                        '-b:a','320k',str(mp3)],check=True)
        files.append(mp3)
    return files
