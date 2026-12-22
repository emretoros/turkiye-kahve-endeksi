import {execFileSync} from 'node:child_process';
execFileSync(process.platform === 'win32' ? 'python' : 'python3', ['-B','-X','utf8','scripts/reports/build.py'], {stdio:'inherit'});
