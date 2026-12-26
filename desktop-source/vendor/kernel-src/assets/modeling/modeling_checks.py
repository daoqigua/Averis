"""Local evidence checks. PASS proves named properties only, never scientific validity."""
import json, math, hashlib, re
from pathlib import Path

def case_id(case):
    """Canonical case id: `id` first, `caseId` alias second."""
    if not isinstance(case, dict): return ''
    for key in ('id', 'caseId'):
        value = case.get(key)
        if isinstance(value, str) and value.strip(): return value.strip()
    return ''

def aggregate(results, errors=None):
    counts={s:sum(x['status']==s for x in results) for s in ('PASS','FAIL','UNKNOWN','REVIEW_REQUIRED')}
    status='FAIL' if counts['FAIL'] else 'REVIEW_REQUIRED' if counts['REVIEW_REQUIRED'] else 'UNKNOWN' if not results or counts['UNKNOWN'] else 'PASS'
    executed=sum(bool(x.get('checks')) for x in results)
    return dict(schemaVersion='modeling-v3.validation-report.1',status=status,verifiedCaseCount=counts['PASS'],
        declaredCaseCount=len(results),executedCaseCount=executed,
        passedCaseCount=counts['PASS'],failedCaseCount=counts['FAIL'],
        notExecutedCaseCount=max(0,len(results)-executed),unknownCaseCount=counts['UNKNOWN'] if results else 1,
        coverage=executed/len(results) if results else 0,scientificConclusionStatus='REVIEW_REQUIRED',
        summary={'total':len(results),'pass':counts['PASS'],'fail':counts['FAIL'],'unknown':counts['UNKNOWN'] if results else 1,'reviewRequired':counts['REVIEW_REQUIRED'],'notExecuted':max(0,len(results)-executed),'negativeCasesDetected':sum(x['status']=='FAIL' and 'neg' in str(x.get('id','')) for x in results)},results=results,errors=errors or [])

def source_path(root, rel):
    p=(Path(root)/rel).resolve();p.relative_to(Path(root).resolve());return p

def resolve_source(root, item):
    p=source_path(root,item['source'])
    if item.get('sha256') and hashlib.sha256(p.read_bytes()).hexdigest()!=item['sha256']: raise ValueError('source_hash_mismatch')
    if p.suffix=='.json':
        obj=json.loads(p.read_text(encoding='utf-8-sig'))
        for key in item['pointer'].split('.'):
            obj=(obj[int(key)] if key.isdigit() else next(x for x in obj if isinstance(x,dict) and x.get('id')==key)) if isinstance(obj,list) else obj[key]
        return obj
    if p.suffix=='.csv':
        import csv
        with p.open(encoding='utf-8-sig',newline='') as f:rows=list(csv.DictReader(f))
        selected=[r for r in rows if all(str(r[k])==str(v) or _numeric_match(r[k],v) for k,v in item.get('filter',{}).items())]
        if len(selected)!=1:raise ValueError('CSV locator must select exactly one row')
        return float(selected[0][item['column']])
    if p.suffix=='.xlsx':
        from openpyxl import load_workbook
        wb=load_workbook(p,read_only=True,data_only=True)
        try:
            ws=wb[item['sheet']]
            if 'cell' in item:return ws[item['cell']].value
            from paper_artifacts import logical_range
            info=logical_range(ws,item.get('headerRows',1))
            if item.get('row')=='last':return ws.cell(info['lastRow'],item['column']).value
            return [info['dataRows'],info['columns']]
        finally: wb.close()
    raise ValueError('unsupported_source_locator')

def _numeric_match(a,b):
    try:return math.isclose(float(a),float(b),rel_tol=0,abs_tol=1e-12)
    except (ValueError,TypeError):return False

def strict_threshold(value, threshold, error_bound=0, precision='raw', relation='lt'):
    if precision!='raw': return 'UNKNOWN'
    if isinstance(value,(str,bool)) or not all(math.isfinite(float(v)) for v in (value,threshold,error_bound)) or error_bound<0: raise ValueError('invalid_threshold_input')
    aliases={'less_than':'lt','less':'lt','below':'lt','at_most':'le','not_greater_than':'le','greater_than':'gt','greater':'gt','above':'gt','at_least':'ge','not_less_than':'ge','equal':'eq','equals':'eq'}
    relation=aliases.get(str(relation).strip().lower(),str(relation).strip().lower())
    if relation not in ('lt','le','gt','ge','eq'): raise ValueError('unsupported_threshold_relation')
    if relation == 'gt':
        if value + error_bound <= threshold:return 'FAIL'
        if value - error_bound > threshold:return 'PASS'
    elif relation == 'ge':
        if value + error_bound < threshold:return 'FAIL'
        if value - error_bound >= threshold:return 'PASS'
    elif relation == 'eq':
        if abs(value-threshold) > error_bound:return 'FAIL'
        return 'PASS'
    elif relation == 'le':
        if value-error_bound > threshold:return 'FAIL'
        if value+error_bound <= threshold:return 'PASS'
    else:
        if value-error_bound>=threshold:return 'FAIL'
        if value+error_bound<threshold:return 'PASS'
    return 'REVIEW_REQUIRED'

def artifact_cases(payload):
    # Never convert solver-authored PASS labels or metrics into reference answers.
    root=payload.get('workspace');out=[]
    if not root:return out
    for i,item in enumerate(payload.get('resultFiles',[])):
        if isinstance(item,dict) and str(item.get('path','')).endswith('.xlsx'):
            out.append(dict(id='artifact-'+str(i),type='workbook_structure',source=item['path'],declared=item))
    diagnostics=[]
    from evidence_cases import generate
    out.extend(generate(root,payload.get('evidenceFiles',[]),diagnostics))
    if diagnostics:payload.setdefault('_evidenceDiagnostics',[]).extend(diagnostics)
    for i,c in enumerate(payload.get('artifactChecks',[])):
        if not isinstance(c,dict):continue
        if 'type' not in c and (c.get('checkId') or c.get('path')):
            out.append({'id':case_id(c) or str(c.get('checkId') or ('artifact-check-'+str(i))),'type':'file_exists','path':c.get('path') or c.get('source'),'expected':c.get('expected','exists')})
        else:
            out.append(dict(c,id=case_id(c) or ('artifact-math-'+str(i))))
    return out

def dispatch(c,payload):
    kind=c.get('type');status='UNKNOWN';details={};checks=[];errors=[]
    if kind=='recomputed_artifact':
        from evidence_cases import validate
        return validate(c)
    if kind in ('moving_balance','dry_basis_moving_balance','radial_profile_consistency','physical_closure'):
        domain_pack=c.get('domainPack') or payload.get('domainPack')
        if domain_pack!='legacy-drying':
            return dict(id=case_id(c),type=kind,status='UNKNOWN',checks=[],errors=['domain_pack_required'],details={'domainPack':domain_pack or None,'requiredDomainPack':'legacy-drying'})
        from domain_packs.legacy_drying import dispatch as legacy_dispatch
        return legacy_dispatch(c,payload)
    if kind=='strict_threshold':
        v=resolve_source(payload['workspace'],c) if 'source' in c else c.get('value')
        status=strict_threshold(v,c['threshold'],c.get('errorBound',0),c.get('precision','raw'),c.get('relation','lt'));checks=['strict_threshold'];details={'rawValue':v,'threshold':c['threshold'],'relation':c.get('relation','lt'),'margin':c['threshold']-v,'errorBound':c.get('errorBound',0)}
    elif kind=='file_exists':
        rel=c.get('path') or c.get('source')
        try:
            p=source_path(payload['workspace'],rel);ok=p.is_file();status='PASS' if ok else 'FAIL';checks=['file_exists'];details={'path':rel,'expected':c.get('expected','exists'),'exists':ok}
        except Exception as exc:
            status='FAIL';checks=[];details={'path':rel};errors=[type(exc).__name__+': '+str(exc)]
    elif kind=='workbook_structure':
        from openpyxl import load_workbook
        p=source_path(payload['workspace'],c['source']);wb=load_workbook(p,read_only=True,data_only=True)
        try:
            d=c['declared'];sheets=d.get('sheets',[]);expected=d.get('rows');actual={ws.title:[ws.max_row-1,ws.max_column] for ws in wb}
            checks=['workbook_rows_sheets'];status='PASS' if sheets and expected is not None and all(s in actual and actual[s][0]==expected for s in sheets) else 'FAIL' if sheets and expected is not None else 'UNKNOWN';details={'actual':actual,'declared':d,'scope':'structure_only'}
        finally:wb.close()
    elif kind=='workbook_contract':
        from openpyxl import load_workbook
        actual=source_path(payload['workspace'],c['source']);template=source_path(payload['workspace'],c['template'])
        awb=load_workbook(actual,read_only=True,data_only=True);twb=load_workbook(template,read_only=True,data_only=True)
        try:
            actual_sheets=awb.sheetnames;template_sheets=twb.sheetnames
            details={'actualSheets':actual_sheets,'templateSheets':template_sheets,'sheets':{}}
            ok=actual_sheets==template_sheets
            def expanded_headers(raw, actual_columns):
                vals=[str(x).strip() if x is not None else '' for x in raw]
                while vals and vals[-1]=='': vals.pop()
                if not any(x in ('…','...') for x in vals): return vals
                index=vals.index('…') if '…' in vals else vals.index('...')
                prefix=vals[:index]
                suffix=vals[index+1:]
                # Expand a declared regular sequence only to the actual workbook
                # width. The template remains authoritative for prefix and suffix
                # labels; no domain-specific column name is hard-coded here.
                if len(prefix)>=3:
                    try:
                        start=float(prefix[1]); step=float(prefix[2])-float(prefix[1])
                        count=max(0,actual_columns-len(prefix)-len(suffix))
                        nums=[round(start+i*step,10) for i in range(count)]
                        return prefix+[str(int(x)) if float(x).is_integer() else str(x) for x in nums]+suffix
                    except Exception: pass
                return vals
            for name in template_sheets:
                aws, tws=awb[name],twb[name]
                ah=next(aws.iter_rows(min_row=1,max_row=1,values_only=True),())
                th=next(tws.iter_rows(min_row=1,max_row=1,values_only=True),())
                def clean(row): return [str(x).strip() if x is not None else '' for x in row]
                ac=clean(ah)
                tc=expanded_headers(th,len(ac))
                while ac and ac[-1]=='': ac.pop()
                while tc and tc[-1]=='': tc.pop()
                def header_equal(a,b):
                    if len(a)!=len(b): return False
                    for x,y in zip(a,b):
                        try:
                            if abs(float(x)-float(y))>1e-9:return False
                        except Exception:
                            if x!=y:return False
                    return True
                match=header_equal(ac,tc)
                physical_columns = int(getattr(aws, 'max_column', len(ac)) or len(ac))
                columns_match = physical_columns == len(tc)
                details['sheets'][name]={'actualColumns':physical_columns,'templateColumns':len(tc),'headersMatch':match,'columnsMatch':columns_match,'actualHeaders':ac,'templateHeaders':tc}
                ok=ok and match and columns_match
            checks=['template_sheet_names','template_headers'];status='PASS' if ok else 'FAIL'
        finally: awb.close();twb.close()
    elif kind=='convergence_evidence':
        p=source_path(payload['workspace'],c['source'])
        if not p.is_file(): return dict(id=case_id(c),type=kind,status='UNKNOWN',checks=[],errors=['convergence_evidence_missing'],details={'source':c['source']})
        d=json.loads(p.read_text(encoding='utf-8-sig'))
        tol=float(d.get('tolerance',0));steps=d.get('steps',[])
        valid=bool(tol>0 and isinstance(steps,list) and steps)
        bad=[s for s in steps if not s.get('converged',False) or not math.isfinite(float(s.get('finalResidual')))] if valid else []
        status='PASS' if valid and not bad else 'FAIL' if valid else 'UNKNOWN'
        checks=['tolerance','iterations','final_residual','all_steps_converged'] if valid else []
        details={'tolerance':tol,'maxIterations':d.get('maxIterations'),'stepCount':len(steps),'badSteps':bad[:5]}
    elif kind=='series_property':
        import numpy as np
        values=np.asarray(resolve_source(payload['workspace'],c),float)
        if values.size==0 or not np.isfinite(values).all():raise ValueError('empty_or_nonfinite_series')
        prop=c['property'];checks=[prop]
        if prop=='nonnegative':ok=bool(np.all(values>=0))
        elif prop=='nonincreasing':ok=bool(np.all(np.diff(values,axis=0)<=c.get('absoluteTolerance',0)))
        else:raise ValueError('unsupported_property')
        status='PASS' if ok else 'FAIL';details={'source':c['source'],'property':prop,'scope':'property_only'}
    elif kind=='source_comparison':
        a=resolve_source(payload['workspace'],c['actual']);b=resolve_source(payload['workspace'],c['reference']);tol=c.get('absoluteTolerance',0)
        status='PASS' if math.isclose(float(a),float(b),rel_tol=0,abs_tol=tol) else 'FAIL';checks=['independent_source_comparison'];details={'actual':a,'reference':b}
    else:errors=['unsupported_type']
    return dict(id=case_id(c),type=kind,status=status,checks=checks,errors=errors,details=details)
