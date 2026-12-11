-- Invented demo masters and patients for the two demo hospitals. Not clinical reference data.
-- Drug master rows carry names and strengths only: schedules, classes, dose limits and interactions
-- must be entered by the hospital (the blueprint forbids generated drug facts).
-- Lab reference ranges below are DEMO values; each lab must enter its own validated ranges.

insert into public.icd10_codes(code, title) values
('A01.0','Typhoid fever'),('A08.4','Viral intestinal infection, unspecified'),('A09','Infectious gastroenteritis and colitis, unspecified'),
('A15.0','Tuberculosis of lung'),('A90','Dengue fever [classical dengue]'),('A91','Dengue haemorrhagic fever'),
('B15.9','Hepatitis A without hepatic coma'),('B34.9','Viral infection, unspecified'),('B35.4','Tinea corporis'),
('B50.9','Plasmodium falciparum malaria, unspecified'),('B54','Unspecified malaria'),('B86','Scabies'),
('C50.9','Malignant neoplasm of breast, unspecified'),('D50.9','Iron deficiency anaemia, unspecified'),('D64.9','Anaemia, unspecified'),
('E03.9','Hypothyroidism, unspecified'),('E05.9','Thyrotoxicosis, unspecified'),('E10.9','Type 1 diabetes mellitus without complications'),
('E11.9','Type 2 diabetes mellitus without complications'),('E28.2','Polycystic ovarian syndrome'),('E55.9','Vitamin D deficiency, unspecified'),
('E66.9','Obesity, unspecified'),('E78.5','Hyperlipidaemia, unspecified'),('E86','Volume depletion'),
('F10.2','Mental and behavioural disorders due to use of alcohol: dependence syndrome'),('F32.9','Depressive episode, unspecified'),
('F41.1','Generalized anxiety disorder'),('G40.9','Epilepsy, unspecified'),('G43.9','Migraine, unspecified'),('G44.2','Tension-type headache'),
('H10.9','Conjunctivitis, unspecified'),('H25.9','Senile cataract, unspecified'),('H66.9','Otitis media, unspecified'),
('I10','Essential (primary) hypertension'),('I20.9','Angina pectoris, unspecified'),('I21.9','Acute myocardial infarction, unspecified'),
('I25.1','Atherosclerotic heart disease'),('I48.9','Atrial fibrillation and atrial flutter, unspecified'),('I50.9','Heart failure, unspecified'),
('I63.9','Cerebral infarction, unspecified'),('I64','Stroke, not specified as haemorrhage or infarction'),
('J00','Acute nasopharyngitis [common cold]'),('J02.9','Acute pharyngitis, unspecified'),('J03.9','Acute tonsillitis, unspecified'),
('J06.9','Acute upper respiratory infection, unspecified'),('J11.1','Influenza with other respiratory manifestations, virus not identified'),
('J18.9','Pneumonia, unspecified'),('J20.9','Acute bronchitis, unspecified'),('J30.4','Allergic rhinitis, unspecified'),
('J44.9','Chronic obstructive pulmonary disease, unspecified'),('J45.9','Asthma, unspecified'),
('K21.9','Gastro-oesophageal reflux disease without oesophagitis'),('K29.7','Gastritis, unspecified'),('K30','Functional dyspepsia'),
('K35.8','Acute appendicitis, other and unspecified'),('K40.9','Unilateral or unspecified inguinal hernia, without obstruction or gangrene'),
('K59.0','Constipation'),('K76.0','Fatty (change of) liver, not elsewhere classified'),('K80.2','Calculus of gallbladder without cholecystitis'),
('L02.9','Cutaneous abscess, furuncle and carbuncle, unspecified'),('L20.9','Atopic dermatitis, unspecified'),('L30.9','Dermatitis, unspecified'),
('L50.9','Urticaria, unspecified'),('M06.9','Rheumatoid arthritis, unspecified'),('M10.9','Gout, unspecified'),('M17.9','Gonarthrosis, unspecified'),
('M25.5','Pain in joint'),('M54.5','Low back pain'),('M79.1','Myalgia'),('M81.9','Osteoporosis, unspecified'),
('N18.9','Chronic kidney disease, unspecified'),('N20.0','Calculus of kidney'),('N39.0','Urinary tract infection, site not specified'),
('N40','Hyperplasia of prostate'),('N92.0','Excessive and frequent menstruation with regular cycle'),('N94.6','Dysmenorrhoea, unspecified'),
('O21.0','Mild hyperemesis gravidarum'),('O24.4','Diabetes mellitus arising in pregnancy'),('O80','Single spontaneous delivery'),
('P59.9','Neonatal jaundice, unspecified'),('R05','Cough'),('R07.4','Chest pain, unspecified'),('R10.4','Other and unspecified abdominal pain'),
('R11','Nausea and vomiting'),('R42','Dizziness and giddiness'),('R50.9','Fever, unspecified'),('R51','Headache'),('R53','Malaise and fatigue'),
('S06.0','Concussion'),('S52.5','Fracture of lower end of radius'),('S93.4','Sprain and strain of ankle'),('T14.1','Open wound of unspecified body region'),
('T63.0','Snake venom'),('T78.4','Allergy, unspecified'),('U07.1','COVID-19, virus identified'),('Z00.0','General medical examination'),
('Z09','Follow-up examination after treatment for conditions other than malignant neoplasms'),('Z34.9','Supervision of normal pregnancy, unspecified')
on conflict do nothing;

do $$
declare
  o record; b record; g0 uuid; g5 uuid; g12 uuid; g18 uuid; rc_gen uuid; rc_sp uuid; rc_pvt uuid; rc_icu uuid;
  svc uuid; d uuid; w uuid; rm uuid; i int; t record; tst uuid; par uuid; sup uuid; drg record; bt uuid;
  dept_gm uuid; dept_ped uuid; dept_ortho uuid; dept_lab uuid;
begin
  for o in select * from public.organisations where is_demo loop
    insert into public.gst_rates(org_id, name, rate_bp, hsn_sac) values (o.id,'Exempt healthcare service',0,'9993') returning id into g0;
    insert into public.gst_rates(org_id, name, rate_bp) values (o.id,'GST 5%',500) returning id into g5;
    insert into public.gst_rates(org_id, name, rate_bp) values (o.id,'GST 12%',1200) returning id into g12;
    insert into public.gst_rates(org_id, name, rate_bp) values (o.id,'GST 18%',1800) returning id into g18;
    insert into public.room_classes(org_id, name, code) values (o.id,'General','GEN') returning id into rc_gen;
    insert into public.room_classes(org_id, name, code) values (o.id,'Semi-private','SPVT') returning id into rc_sp;
    insert into public.room_classes(org_id, name, code) values (o.id,'Private','PVT') returning id into rc_pvt;
    insert into public.room_classes(org_id, name, code) values (o.id,'ICU','ICU') returning id into rc_icu;

    -- services and tariffs (org-wide)
    for t in select * from (values
      ('CONS-GM','OPD consultation – General Medicine','consultation',60000,72000,50000,66000),
      ('CONS-PED','OPD consultation – Paediatrics','consultation',60000,72000,50000,66000),
      ('CONS-ORTHO','OPD consultation – Orthopaedics','consultation',70000,84000,60000,77000),
      ('LAB-CBC','Complete blood count','lab',35000,42000,30000,38500),
      ('LAB-FBS','Fasting blood sugar','lab',12000,14400,10000,13200),
      ('LAB-CREAT','Serum creatinine','lab',25000,30000,20000,27500),
      ('LAB-K','Serum potassium','lab',30000,36000,25000,33000),
      ('XR-CHEST','X-ray chest PA view','radiology',45000,54000,40000,49500),
      ('PROC-DRESS','Wound dressing – small','procedure',20000,24000,15000,22000),
      ('PROC-NEB','Nebulisation','procedure',15000,18000,12000,16500),
      ('PKG-HC1','Basic health check package','package',150000,150000,150000,135000),
      ('ROOM-GEN','Bed charges – General ward (per day)','room',150000,180000,120000,165000)
    ) as x(code, name, kind, cash, ins, scheme, corp) loop
      insert into public.services(org_id, code, name, kind, gst_rate_id) values (o.id, t.code, t.name, t.kind, g0) returning id into svc;
      insert into public.tariffs(org_id, service_id, patient_category, price_paise, effective_from)
      values (o.id, svc, 'cash', t.cash, date '2026-04-01'), (o.id, svc, 'insurance', t.ins, date '2026-04-01'),
             (o.id, svc, 'scheme', t.scheme, date '2026-04-01'), (o.id, svc, 'corporate', t.corp, date '2026-04-01');
    end loop;
    -- an older cash version shows the history: the 01-Apr price replaced the 01-Jan one
    insert into public.tariffs(org_id, service_id, patient_category, price_paise, effective_from, effective_to, version)
    select o.id, id, 'cash', 50000, date '2026-01-01', date '2026-03-31', 0 from public.services where org_id = o.id and code = 'CONS-GM';
    update public.tariffs set version = version + 1 where org_id = o.id and service_id = (select id from public.services where org_id = o.id and code = 'CONS-GM') and patient_category = 'cash';

    -- discount limits
    insert into public.discount_limits(org_id, role_id, max_percent_bp, max_amount_paise)
    select o.id, r.id, x.pct, x.amt from public.roles r join (values ('billing',1000,100000),('branch_admin',2500,1000000)) x(k,pct,amt) on x.k = r.key
    where r.org_id = o.id and r.is_system;

    -- drug master (names and strengths only)
    for drg in select * from (values
      ('Paracetamol','Calpol (demo)','500 mg',500,'tablet','oral'),('Amoxicillin',null,'500 mg',500,'capsule','oral'),
      ('Azithromycin',null,'500 mg',500,'tablet','oral'),('Cetirizine',null,'10 mg',10,'tablet','oral'),
      ('Pantoprazole',null,'40 mg',40,'tablet','oral'),('Metformin',null,'500 mg',500,'tablet','oral'),
      ('Amlodipine',null,'5 mg',5,'tablet','oral'),('Atorvastatin',null,'10 mg',10,'tablet','oral'),
      ('Ibuprofen',null,'400 mg',400,'tablet','oral'),('Ondansetron',null,'4 mg',4,'tablet','oral'),
      ('Telmisartan',null,'40 mg',40,'tablet','oral'),('Levothyroxine',null,'50 mcg',0.05,'tablet','oral'),
      ('Diclofenac',null,'50 mg',50,'tablet','oral'),('Salbutamol',null,'100 mcg/dose',0.1,'inhaler','inhalation'),
      ('Oral rehydration salts',null,'21 g sachet',null,'other','oral')
    ) as x(gen, brand, strength, mg, form, route) loop
      insert into public.drugs(org_id, generic_name, brand_name, strength, strength_mg, form, route) values (o.id, drg.gen, drg.brand, drg.strength, drg.mg, drg.form, drg.route);
    end loop;
    insert into public.suppliers(org_id, name, gstin, phone) values (o.id, 'Demo Pharma Distributors', '27AAAAA0000A1Z5', '+91 90000 00099') returning id into sup;

    -- lab tests (DEMO ranges)
    for t in select * from (values ('CBC','Complete blood count','LAB-CBC','EDTA (purple)',240),('FBS','Fasting blood sugar','LAB-FBS','Fluoride (grey)',120),
                                   ('CREAT','Serum creatinine','LAB-CREAT','Plain (red)',240),('K','Serum potassium','LAB-K','Plain (red)',120)) x(code,name,svc,cont,tat) loop
      insert into public.lab_tests(org_id, code, name, container, tat_minutes, service_id)
      values (o.id, t.code, t.name, t.cont, t.tat, (select id from public.services where org_id = o.id and code = t.svc)) returning id into tst;
      if t.code = 'CBC' then
        insert into public.lab_parameters(org_id, test_id, name, unit, sort, delta_percent) values (o.id, tst, 'Haemoglobin', 'g/dL', 1, 20) returning id into par;
        insert into public.lab_ref_ranges(org_id, parameter_id, sex, age_min_years, low, high, critical_low, critical_high) values
          (o.id, par, 'male', 18, 13, 17, 7, 20), (o.id, par, 'female', 18, 12, 15, 7, 20);
        insert into public.lab_ref_ranges(org_id, parameter_id, sex, age_max_years, low, high, critical_low, critical_high) values (o.id, par, 'any', 18, 11, 15, 7, 20);
        insert into public.lab_parameters(org_id, test_id, name, unit, sort) values (o.id, tst, 'Total WBC count', '/cumm', 2) returning id into par;
        insert into public.lab_ref_ranges(org_id, parameter_id, low, high, critical_low, critical_high) values (o.id, par, 4000, 11000, 2000, 30000);
        insert into public.lab_parameters(org_id, test_id, name, unit, sort) values (o.id, tst, 'Platelet count', 'lakh/cumm', 3) returning id into par;
        insert into public.lab_ref_ranges(org_id, parameter_id, low, high, critical_low, critical_high) values (o.id, par, 1.5, 4.5, 0.5, 10);
      elsif t.code = 'FBS' then
        insert into public.lab_parameters(org_id, test_id, name, unit, sort) values (o.id, tst, 'Glucose, fasting', 'mg/dL', 1) returning id into par;
        insert into public.lab_ref_ranges(org_id, parameter_id, low, high, critical_low, critical_high) values (o.id, par, 70, 100, 50, 400);
      elsif t.code = 'CREAT' then
        insert into public.lab_parameters(org_id, test_id, name, unit, sort, delta_percent) values (o.id, tst, 'Creatinine', 'mg/dL', 1, 30) returning id into par;
        insert into public.lab_ref_ranges(org_id, parameter_id, sex, low, high, critical_high) values (o.id, par, 'male', 0.7, 1.3, 7), (o.id, par, 'female', 0.6, 1.1, 7);
      else
        insert into public.lab_parameters(org_id, test_id, name, unit, sort) values (o.id, tst, 'Potassium', 'mmol/L', 1) returning id into par;
        insert into public.lab_ref_ranges(org_id, parameter_id, low, high, critical_low, critical_high) values (o.id, par, 3.5, 5.1, 2.8, 6.2);
      end if;
    end loop;

    for b in select * from public.branches where org_id = o.id loop
      select id into dept_gm from public.departments where branch_id = b.id and name = 'General Medicine';
      select id into dept_ped from public.departments where branch_id = b.id and name = 'Paediatrics';
      select id into dept_ortho from public.departments where branch_id = b.id and name = 'Orthopaedics';
      -- doctors (invented; registration numbers marked DEMO)
      for t in select * from (values
        ('a1000000-0000-4000-8000-000000000001'::uuid,'Dr. Asha Kulkarni','MBBS, MD (Medicine)','MMC-DEMO-1001','General Medicine','CONS-GM','Room 1'),
        ('a1000000-0000-4000-8000-000000000001'::uuid,'Dr. Rohan Deshpande','MBBS, MD (Paediatrics)','MMC-DEMO-1002','Paediatrics','CONS-PED','Room 2'),
        ('a1000000-0000-4000-8000-000000000001'::uuid,'Dr. Meera Joshi','MBBS, MS (Ortho)','MMC-DEMO-1003','Orthopaedics','CONS-ORTHO','Room 3'),
        ('a1000000-0000-4000-8000-000000000002'::uuid,'Dr. Vikram Patil','MBBS, MD (Medicine)','MMC-DEMO-1004','General Medicine','CONS-GM','Room 1'),
        ('b1000000-0000-4000-8000-000000000001'::uuid,'Dr. Anil Srivastava','MBBS, MD (Medicine)','UPMC-DEMO-2001','General Medicine','CONS-GM','Room 1'),
        ('b1000000-0000-4000-8000-000000000001'::uuid,'Dr. Neha Tripathi','MBBS, DCH','UPMC-DEMO-2002','Paediatrics','CONS-PED','Room 2')
      ) x(br, name, qual, reg, spec, svc, room) where x.br = b.id loop
        insert into public.doctors(org_id, branch_id, department_id, name, qualification, registration_no, council, specialty, consult_service_id)
        values (o.id, b.id, case t.spec when 'Paediatrics' then dept_ped when 'Orthopaedics' then dept_ortho else dept_gm end,
                t.name, t.qual, t.reg, case when t.reg like 'MMC%' then 'Maharashtra Medical Council' else 'UP Medical Council' end, t.spec,
                (select id from public.services where org_id = o.id and code = t.svc)) returning id into d;
        for i in 1..6 loop
          insert into public.doctor_schedules(org_id, branch_id, doctor_id, weekday, start_time, end_time, slot_minutes, room) values (o.id, b.id, d, i, '09:30', '13:30', 15, t.room);
          insert into public.doctor_schedules(org_id, branch_id, doctor_id, weekday, start_time, end_time, slot_minutes, room) values (o.id, b.id, d, i, '17:00', '19:00', 15, t.room);
        end loop;
      end loop;
      -- wards, rooms, beds
      for t in select * from (values ('General Ward','1',rc_gen,'GW',10,5),('Semi-private Ward','2',rc_sp,'SP',4,2),('Private Rooms','2',rc_pvt,'PV',2,1),('ICU','3',rc_icu,'ICU',4,4)) x(name,floor,rc,pfx,beds,per_room) loop
        insert into public.wards(org_id, branch_id, name, floor, room_class_id) values (o.id, b.id, t.name, t.floor, t.rc) returning id into w;
        for i in 1..t.beds loop
          if (i - 1) % t.per_room = 0 then
            insert into public.rooms(org_id, branch_id, ward_id, name) values (o.id, b.id, w, t.pfx || '-R' || ((i - 1) / t.per_room + 1)) returning id into rm;
          end if;
          insert into public.beds(org_id, branch_id, ward_id, room_id, code) values (o.id, b.id, w, rm, t.pfx || '-' || lpad(i::text, 2, '0'));
        end loop;
      end loop;
      -- pharmacy stock through the ledger (one already-expired batch shows the sale block)
      for drg in select * from public.drugs where org_id = o.id loop
        insert into public.drug_batches(org_id, branch_id, drug_id, batch_no, expiry_date, mrp_paise, cost_paise)
        values (o.id, b.id, drg.id, 'DEMO' || upper(left(replace(drg.generic_name,' ',''),4)) || '27', date '2027-09-30', case when drg.form = 'inhaler' then 25000 else 300 + (length(drg.generic_name) * 37) end, 0) returning id into bt;
        insert into public.stock_ledger(org_id, branch_id, drug_id, batch_id, qty_change, reason, note) values (o.id, b.id, drg.id, bt, 200, 'grn', 'Opening demo stock');
        insert into public.reorder_levels(org_id, branch_id, drug_id, level, reorder_qty) values (o.id, b.id, drg.id, 50, 200);
        if drg.generic_name = 'Paracetamol' then
          insert into public.drug_batches(org_id, branch_id, drug_id, batch_no, expiry_date, mrp_paise) values (o.id, b.id, drg.id, 'DEMOEXP26', date '2026-11-30', 200) returning id into bt;
          insert into public.stock_ledger(org_id, branch_id, drug_id, batch_id, qty_change, reason, note) values (o.id, b.id, drg.id, bt, 20, 'grn', 'Opening demo stock (expired)');
        end if;
      end loop;
      insert into public.queue_displays(org_id, branch_id, label) values (o.id, b.id, b.name || ' OPD');
    end loop;
  end loop;
end $$;

-- invented demo patients
insert into public.patients(org_id, branch_id, full_name, sex, dob, mobile, city, state, category)
select b.org_id, b.id, x.name, x.sex, x.dob::date, x.mobile, b.city, b.state, x.cat
from public.branches b join (values
  ('a1000000-0000-4000-8000-000000000001','Priya Sharma (Demo)','female','1990-03-14','9000000001','cash'),
  ('a1000000-0000-4000-8000-000000000001','Rahul Verma (Demo)','male','1978-07-02','9000000002','insurance'),
  ('a1000000-0000-4000-8000-000000000001','Aarav Nair (Demo)','male','2019-11-20','9000000003','cash'),
  ('a1000000-0000-4000-8000-000000000001','Sunita Pawar (Demo)','female','1965-01-30','9000000004','scheme'),
  ('a1000000-0000-4000-8000-000000000002','Imran Shaikh (Demo)','male','1985-05-05','9000000005','corporate'),
  ('b1000000-0000-4000-8000-000000000001','Kavita Mishra (Demo)','female','1982-09-09','9000000011','cash'),
  ('b1000000-0000-4000-8000-000000000001','Ramesh Yadav (Demo)','male','1958-12-25','9000000012','scheme'),
  ('b1000000-0000-4000-8000-000000000001','Ananya Singh (Demo)','female','2016-06-15','9000000013','cash')
) x(br, name, sex, dob, mobile, cat) on b.id = x.br::uuid;
insert into public.patient_allergies(org_id, branch_id, patient_id, substance, reaction, severity)
select org_id, branch_id, id, 'Amoxicillin', 'Rash (demo)', 'severe' from public.patients where full_name in ('Rahul Verma (Demo)','Ramesh Yadav (Demo)');
insert into public.patient_consents(org_id, branch_id, patient_id, purpose, granted)
select org_id, branch_id, id, 'Treatment and record keeping', true from public.patients;
