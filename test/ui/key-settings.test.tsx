import {fireEvent,render,screen} from '@testing-library/react';
import {it,expect,vi} from 'vitest';
import {KeySettings} from '../../src/components/KeySettings.tsx';
import {deepseekBase, openaiBase, type PublicStatus} from '../../src/shared/access.ts';

function setup(patch:Partial<PublicStatus>={}) {
  const status:PublicStatus = {mode:'public',ai:true,market:true,bases:[deepseekBase,openaiBase],
    base:deepseekBase,model:'deepseek-flash',expires:null,scope:'scope',...patch};
  const save=vi.fn(async()=>{}), exit=vi.fn(async()=>{});
  render(<KeySettings status={status} onSave={save} onExit={exit} onClose={vi.fn()}/>);
  return {save,exit};
}
const update=(label:string,value:string)=>fireEvent.change(screen.getByLabelText(label),{target:{value}});
const submit=()=>fireEvent.click(screen.getByRole('button',{name:'保存设置'}));

it('password inputs start empty and submit only an updated market credential',()=>{
  const {save}=setup();
  for(const label of ['同花顺 API Key','AI API Key']) {
    const input=screen.getByLabelText(label) as HTMLInputElement;
    expect(input.type).toBe('password');
    expect(input.value).toBe('');
  }
  update('同花顺 API Key','  test-market  ');
  submit();
  expect(save).toHaveBeenCalledWith({marketKey:'test-market'});
  expect(localStorage.length+sessionStorage.length).toBe(0);
});

it('changing the endpoint clears a typed key and requires a new credential and model',()=>{
  const {save}=setup();
  update('AI API Key','old-credential');
  update('AI API 地址',openaiBase);
  expect((screen.getByLabelText('AI API Key') as HTMLInputElement).value).toBe('');
  submit();
  expect(screen.getByRole('alert').textContent).toContain('重新填写');
  expect(save).not.toHaveBeenCalled();
  update('AI API Key','new-credential');
  update('模型名称','demo-model');
  submit();
  expect(save).toHaveBeenCalledWith({base:openaiBase,model:'demo-model',aiKey:'new-credential'});
});

it('removing AI leaves market access intact and surfaces only safe failures',async()=>{
  const {save}=setup({market:false});
  save.mockRejectedValueOnce(Error('untrusted failure'));
  fireEvent.click(screen.getByRole('button',{name:'移除'}));
  submit();
  expect(save).toHaveBeenCalledWith({aiKey:null});
  expect((await screen.findByRole('alert')).textContent).toContain('连接失败');
});

it('device exit is distinct from clearing keys and requires confirmation',()=>{
  const {exit,save}=setup();
  fireEvent.click(screen.getByRole('button',{name:'退出此设备'}));
  expect(exit).not.toHaveBeenCalled();
  expect(screen.getByText(/退出后无法再访问/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'确认退出'}));
  expect(exit).toHaveBeenCalledTimes(1);
  expect(save).not.toHaveBeenCalled();
});
