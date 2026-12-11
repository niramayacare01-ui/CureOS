-- Two invented demo hospitals for isolation testing. No real data.
insert into public.organisations (id, name, legal_name, city, state, phone, email, is_demo) values
 ('a0000000-0000-4000-8000-000000000001','Sunrise Multispeciality Hospital (Demo)','Sunrise Health Pvt Ltd (Demo)','Pune','Maharashtra','+91 20 0000 0001','admin@sunrise.demo',true),
 ('b0000000-0000-4000-8000-000000000002','Ganga Care Hospital (Demo)','Ganga Care Trust (Demo)','Varanasi','Uttar Pradesh','+91 542 000 0002','admin@gangacare.demo',true);

insert into public.branches (id, org_id, name, code, city, state, bed_count) values
 ('a1000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','Sunrise Kothrud','KTH','Pune','Maharashtra',60),
 ('a1000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000001','Sunrise Wakad','WKD','Pune','Maharashtra',40),
 ('b1000000-0000-4000-8000-000000000001','b0000000-0000-4000-8000-000000000002','Ganga Care Main','MAIN','Varanasi','Uttar Pradesh',80);

insert into public.departments (org_id, branch_id, name, kind)
select b.org_id, b.id, d.name, d.kind
from public.branches b
cross join (values ('General Medicine','clinical'),('Paediatrics','clinical'),('Obstetrics & Gynaecology','clinical'),
                   ('Orthopaedics','clinical'),('Emergency','clinical'),('Laboratory','diagnostic'),('Radiology','diagnostic'),
                   ('Pharmacy','support'),('Billing','administrative'),('Front Office','administrative')) as d(name, kind)
where b.id in ('a1000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000002','b1000000-0000-4000-8000-000000000001');
