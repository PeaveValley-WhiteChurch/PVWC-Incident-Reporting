from reportlab.pdfgen import canvas
from reportlab.lib.colors import HexColor, white, black
from reportlab.lib.pagesizes import letter
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib.utils import simpleSplit
from reportlab.lib.enums import TA_LEFT
from pathlib import Path
import math,json,uuid
OUT=Path(__file__).resolve().parent
OUT.mkdir(parents=True,exist_ok=True)
for name,fn in [('PV','DejaVuSans.ttf'),('PV-Bold','DejaVuSans-Bold.ttf')]:
    pdfmetrics.registerFont(TTFont(name,'/usr/share/fonts/truetype/dejavu/'+fn))
INK='#1B2D26'; GREEN='#174B32'; GREEN2='#2C6948'; PALE='#EDF5EF'; LINE='#D6E3DA'; MUTED='#52675D'; RED='#A63434'; REDPALE='#FAECE9'; GOLD='#DFA747'; DARK='#243D35'; SKY='#DCEBEF'; GREY='#E1E6E5'; GRAY='#667A75'; BLUE='#3A718B'; WHITE='#FFFFFF'
def H(c):return HexColor(c)
MO=("Missouri Division of Fire Safety | Fire Fighter I/II certification", "https://dfs.dps.mo.gov/programs/training/firefighterI-II.php")
NFPA=("NFPA 1010 (2024) | firefighter professional qualifications overview","https://www.nfpa.org/codes-and-standards/nfpa-1010-standard-development/1010")
COURSES=[
dict(id='01',slug='apparatus-readiness',title='Apparatus Readiness',subtitle='Stationary walkaround and deficiency reporting',cat='Apparatus / Pump Operations',mins=45,mode='Station / classroom',scope='Stationary visual inspection only. No driving, starting, climbing, crawling beneath a vehicle, or pump operation.',goal='Recognize readiness issues, perform a repeatable ground-level sweep, and report defects without declaring unsafe apparatus ready.',
objectives=['Identify the major exterior and equipment areas on the Engine, Tanker or Brush Truck.','Use a consistent ground-level inspection path and the local checklist.','Identify a critical defect, isolate affected equipment and notify the officer.'],
equipment=['Approved parked apparatus or printed vehicle photos; local truck-check form; wheel chocks placed by authorized personnel; flashlight; training-only defect cards; pen.','For any unavailable apparatus, use photographs and a tabletop checklist rather than interacting with it.'],
timeline=[('5','Brief: scope, PPE, stop signal'),('10','Class: readiness vs. authorization'),('10','Demonstrate walkaround'),('15','Pairs: inspection and defect inject'),('5','Debrief / evaluation')],
safety=['Use a level, restricted area with the vehicle secured by an authorized person: engine off, brake set, chocks as required, keys controlled. Maintain response access.','Observe from ground level only; do not open hot or pressurized systems, release brakes, climb, work underneath or touch leaks.','Any suspected safety-critical defect means stop, notify leadership, and follow the department out-of-service procedure; no trainee return-to-service decisions.'],
panels=[('Secure the unit','Confirm parked, engine off and secured; set the boundary before approaching.'),('Walk one full circuit','Look at the tires, visible leaks, body, lenses, mirrors and obvious damage from a safe distance.'),('Verify equipment','Inspect accessible compartments, compare contents to checklist, and confirm items are retained.'),('Report and isolate','Identify the unit and defect; notify an officer and follow the out-of-service process.')],
steps=[('Prepare the station','Instructor confirms the vehicle is secured and explains the stop command. Identify apparatus, PPE and route; obtain the local checklist.'),('Begin a consistent sweep','Start at an agreed corner and move around the apparatus at walking pace. Keep the apparatus in sight; avoid blind spots and traffic.'),('Observe the visible condition','Look for a visibly low or damaged tire, loose or damaged body components, obstructed lights or mirrors, or fluid beneath the unit. Do not test or touch a suspected leak.'),('Check accessible equipment','From ground level, identify compartments, inventory items and retention devices. Only open access panels the instructor has deemed safe; secure them after checking.'),('Classify and communicate','Record the apparatus ID, observed issue and location. Report suspected brake, steering, tire, structural or other safety-critical problems immediately; refer all uncertain findings to the officer.'),('Reset and document','Leave doors and tools secure; instructor verifies the area and records the simulated findings. Actual defects go into the proper repair request, not a fictitious training record.')],
scenario=['Place a paper card near a wheel reading “visible sidewall damage.”','Say that a compartment has an unsecured tool and a simulated fluid spot is under the vehicle.','Trainee stops the affected check, reports the unit and defect, secures only items safe to handle and requests officer review. No driving or repair.'],
checks=['Verifies training boundary and secured, stationary unit.','Completes an organized, ground-level sweep.','Points out at least three relevant inspection areas.','Identifies the simulated defect and its location.','Reports promptly; does not declare a questionable unit serviceable.','Returns checklist and leaves equipment secured.'],
quiz=[('Why do we start at the same point?','A repeatable route reduces missed areas and improves handover.'),('What do you do with an apparent brake or tire safety defect?','Stop, notify the responsible officer, follow out-of-service procedure; do not operate.'),('Does completing the visual check certify the vehicle roadworthy?','No. Manufacturer-required checks, authorized operator inspection and maintenance remain necessary.')],
refs=[('Alton Fire Department | 2026 SOP, Inspection of Vehicles','https://cityofaltonil.gov/wp-content/uploads/2026/01/Fire_Department_SOP_2026_update.pdf#page=38'),('NFPA 1910 (2024) | in-service emergency vehicle inspection and maintenance','https://www.nfpa.org/codes-and-standards/nfpa-1910-standard-development/1910'),NFPA,MO]),
dict(id='02',slug='scba-readiness',title='SCBA Readiness',subtitle='Component recognition and visual inspection',cat='SCBA / PPE',mins=60,mode='Clean station / classroom',scope='No cylinder filling, valve opening, regulator functional testing, donning on air, smoke, confined space, or disassembly in this introductory lesson.',goal='Identify the core components of SCBA, recognize visible damage or unclear service status, and escalate a concern to the designated officer.',
objectives=['Identify cylinder, harness/backplate, facepiece, hoses, regulator and PASS device.','Explain how to verify identity and service labels using the correct model instructions.','Recognize unsafe conditions and explain the isolation and documentation process.'],
equipment=['Clean and verified serviceable demonstration SCBA or decommissioned training-only props; exact Scott and Draeger model manuals if available; printed defect cards; SCBA inventory access; instructor checklist.','Use images only if equipment condition, cylinder status or manufacturer instructions cannot be verified. Do not handle questionable cylinders.'],
timeline=[('10','Brief: respiratory protection and limits'),('10','Class: components and model differences'),('10','Instructor shows external inspection'),('20','Stations: identify and report defects'),('10','Evaluation and review')],
safety=['Keep SCBA on a stable surface; use only approved equipment and trained supervision. Do not disconnect fittings or move a suspect cylinder.','Never infer readiness from appearance or a pressure gauge alone. Manufacturer-specific functional checks, servicing, medical evaluation and fit testing are separate requirements.','If an item is defective, overdue, unclear or incompatible, stop and identify it as unavailable for use until a qualified person assesses it.'],
panels=[('Identify the parts','Point to the cylinder, carrier, straps, hose, regulator and PASS without operating them.'),('Look for visible defects','Look at accessible straps, shell, hose and lens; do not remove or open components.'),('Read identity and status','Compare the equipment label, test information and indicated pressure to its own manual; no universal pressure threshold.'),('Separate and report','Flag questionable equipment; record the ID and issue. Do not repair or use it.')],
steps=[('Set up a clean station','Instructor verifies model, training suitability and serviceable status before using equipment. Keep cylinder secured; clarify which equipment is a training prop.'),('Identify common components','Use the model diagram to locate the cylinder, backplate, harness, pressure indication, hoses, regulator, facepiece and PASS. Explain the role of each.'),('Visually inspect accessible surfaces','Observe straps for fraying, buckles for damage, shell/backplate for cracks, hoses for abrasion and facepiece for obvious cuts, deformation or lens damage. Do not manipulate suspect fittings.'),('Verify labels and displayed status','Find the cylinder identifier and test markings. Ask the instructor to interpret them with the exact model and cylinder instructions; verify the required inspection and air status through approved procedures, not a guess.'),('Respond to a defect','Describe the component and issue; stop use. If safe, isolate or mark the equipment per local procedure and notify the responsible officer. Update the appropriate SCBA inventory status only under the local process.'),('Review next-level requirements','Instructor explains that proper model-specific inspection, manufacturer-approved testing, fit testing and maintenance are separate qualified activities. Return demo equipment as instructed.')],
scenario=['Use a printed card depicting a visibly cut strap or damaged lens.','Present a cylinder label with a simulated test date that cannot be verified.','Expected response: no on-air drill; identify the problem, notify supervision, and refer to the manufacturer / qualified technician.'],
checks=['Identifies at least five major components correctly.','Keeps cylinder and equipment secured; no unauthorized manipulation.','Points out the simulated visible defect.','Explains how to verify model-specific service status.','Explains that appearance and pressure alone do not establish readiness.','Reports and isolates suspect equipment without attempting repair.'],
quiz=[('Can a member use a visually clean SCBA without further checks?','No. Required model-specific inspection, service status and fit/medical requirements still apply.'),('What should you do with a cylinder whose service/test status is unclear?','Do not use or fill it; notify the designated officer and refer to qualified evaluation.'),('Why are Scott and Draeger checks not interchangeable?','Models may have different components, procedures, indications and manufacturer limits.')],
refs=[('Rogers Fire Department | standardized SCBA inspection and maintenance skill sheet','https://www.rogersar.gov/DocumentCenter/View/20300/Standardized-Skill_SCBA-Inspection-and-Maintenance'),('NIOSH | Care and Maintenance of SCBA Units (model-specific instructions)','https://archive.cdc.gov/www_cdc_gov/niosh/npptl/usernotices/notices/notice06292012.html'),('NFPA 1850 (2026) | PPE and SCBA selection, care and maintenance','https://www.nfpa.org/en/codes-and-standards/nfpa-1850-standard-development/1850'),MO]),
dict(id='03',slug='dry-hose-handling',title='Dry Hose Handling',subtitle='Controlled deployment, inspection and reset',cat='Fire Operations',mins=60,mode='Closed practice area',scope='Dry, disconnected hose only. No pump, hydrant, charged line, fire attack, entry, climbing or moving vehicle.',goal='Move and lay out a dry hose section safely as a team, recognize handling hazards and report damage before reset.',
objectives=['Plan a clear dry-hose path and assign lead and support roles.','Move dry hose under control, avoiding pinch points, twists and trip hazards.','Inspect jacket and couplings, flag suspected damage, and reset safely.'],
equipment=['Clean, dry, inspected training hose laid on ground; cones; gloves and suitable footwear / PPE per local assessment; training defect photos; inspection checklist.','Select a manageable length and weight for the crew. Use only dry hose disconnected from any water source; use a ground-level prop instead of an apparatus hose bed.'],
timeline=[('10','Brief: exclusion zone and PPE'),('10','Class: hose handling and hazards'),('10','Instructor demo: path and roles'),('20','Partner dry stretch and inspection'),('10','Evaluate, reset, debrief')],
safety=['Establish an exclusion zone on a level, dry surface away from apparatus movement and traffic. Use serviceable equipment and PPE; never run.','Do not wrap hose around body parts, step into loops, yank a stuck coupling, lift beyond capacity, or place hands between heavy couplings.','Keep hose unpressurized and disconnected throughout. Stop on snags, imbalance, trip hazards or discomfort; reset together.'],
panels=[('Set the practice lane','Lay disconnected hose on a clean ground-level staging area. Cone the path and identify the finish point.'),('Move as a pair','Lead guides the end; support feeds and controls slack. Walk, communicate and stop at snags.'),('Check the whole path','Review the layout for twists, tight bends, tripping hazards and visible jacket/coupling damage.'),('Reset or tag','Report faults; keep damaged hose out of service pending review. Return clean verified hose to staging.')],
steps=[('Prepare the cold drill','Choose an isolated level lane. Check that the line is clean, dry, disconnected and manageable. Mark start/finish points; assign lead, support and evaluator.'),('Plan the stretch','Walk the route first without hose. Identify likely snags, corners and trip points. Agree on clear verbal instructions and a stop signal.'),('Demonstrate controlled movement','The instructor demonstrates a safe two-person lift/carry suited to the hose weight. Lead guides the end along the path; support feeds the hose from staging and manages slack.'),('Practice at walking pace','Move together. Keep hands and feet clear of couplings and loops. If a snag occurs, call stop, set the load down safely, clear the obstruction together and resume on instructor approval.'),('Inspect the layout','Walk the whole line. Look for twists, sharp bends, abrasion, cuts, flattened damage, bent couplings or missing/damaged visible gaskets. Do not force connections or service-test hose.'),('Reset and evaluate','Flag suspected defects and report the ID if available. Clean and dry as directed; return serviceable hose to the department-approved load or ground station under supervision. Keep damaged hose separate.')],
scenario=['Place cones as a shallow bend and a mock snag marker on the route.','Hand the support member a photo of a damaged coupling or cut hose jacket.','Expected response: stop, communicate, safely resolve the simulated snag, flag any suspect item, never charge the line.'],
checks=['Verifies disconnected, dry hose and a protected practice lane.','Assigns lead/support and communicates before movement.','Uses safe controlled handling and avoids loops/pinch points.','Stops and coordinates when a snag is introduced.','Identifies jacket/coupling defect and keeps suspect hose separate.','Restores training lane and demonstrates correct reset procedure.'],
quiz=[('What should you do when a line catches on a corner?','Call stop; set down/control the load, clear the snag together and resume only when safe.'),('Why inspect the entire hose rather than only the nozzle end?','Damage, twists or loose components may be anywhere along the line.'),('Is a successful dry stretch approval to charge or attack a fire?','No. This exercise only practices dry handling; charged-line and fire attack training are separate.')],
refs=[('Golder Ranch Fire District | hose deployment practical skill sheet (adapted to dry ground practice)','https://grfdaz.gov/wp-content/uploads/2026/02/Hose-Deployment-2.5-Triple-Load.pdf'),('Illinois State Fire Marshal | Basic Operations Firefighter, NFPA 1010 (2024), hose inspection and defects','https://sfm.illinois.gov/content/dam/soi/en/web/sfm/sfmdocuments/documents/pse/practical-task-books/basicoperationsfirefighter-NFPA1010-24.pdf#page=155'),('NFPA 1962 | hose care/inspection; consolidated into NFPA 1930','https://www.nfpa.org/en/codes-and-standards/nfpa-1962-standard-development/1962'),MO]),
dict(id='04',slug='incident-accountability',title='Incident Accountability',subtitle='ICS roles, accountability board and PAR tabletop',cat='Incident Command / Safety',mins=45,mode='Classroom tabletop',scope='Simulated incident only. No actual emergency radio channel, response, building entry or rescue operations.',goal='Use a mock incident command structure to track crews and assignments, verify a personnel accountability report (PAR), and promptly identify an accountability discrepancy.',
objectives=['Describe the responsibilities of Command, the crew lead and the accountability recorder.','Track assigned crews, personnel counts, location and task on a board.','Conduct a simulated PAR and report an unconfirmed member without guessing.'],
equipment=['Whiteboard or department command clipboard; fictional unit cards, names/tags; paper scenario map; marker; training-only radio or verbal simulation.','Use made-up identifiers for the simulation; do not transmit practice traffic on an operational channel.'],
timeline=[('5','Brief: simulation and stop signal'),('10','Class: ICS, assigned crews and accountability'),('10','Board demonstration and PAR'),('15','Tabletop incident and discrepancy'),('5','Debrief / evaluation')],
safety=['This is a tabletop exercise, not authorization for incident command, interior operations or firefighter rescue. Use fictional unit assignments.','Do not use a live incident frequency or disturb normal department response. All role-play reports are prefaced by “Exercise.”','An unaccounted member in a real incident requires immediate command notification and the approved emergency procedure; do not invent a rescue plan during the exercise.'],
panels=[('Establish Command','Give the simulation one incident commander and a recorder. Open a board before assigning crews.'),('Assign and track','Each crew receives a task and location; record identifier, lead and count. Update changes.'),('Verify the PAR','When requested, crew lead confirms actual member presence and reports unit, confirmed count and location.'),('Escalate a gap','If a member cannot be verified, report the discrepancy promptly. Record it and follow the local emergency procedure.')],
steps=[('Set the simulation','Instructor identifies this as an exercise and assigns an IC, accountability recorder and fictional crew leads. Explain the stop signal and the board columns.'),('Check in crews','Give each mock crew a unit identifier, crew lead and member tags. Recorder verifies total personnel against the tags, not a presumed unit staffing level.'),('Track assignments','IC gives each crew a simulated location/task and supervisor; recorder updates the board. When a crew moves, explicitly confirm and update the new assignment.'),('Request a PAR','Instructor injects a condition requiring accountability verification under the department SOG. IC requests a PAR; crew leads verify every assigned member by direct confirmation within the exercise.'),('Report precisely','Crew lead reports the unit, confirmed count, assignment/location and any discrepancy using the local format. Example exercise: “Engine crew, two of two accounted for, staging.” No guessing.'),('Manage the discrepancy and close','Instructor withholds one fictional tag. Crew lead reports an unconfirmed member immediately with last known assignment/location if known. IC acknowledges, records and describes activating the local emergency procedure; after resolution, reconcile the board and debrief.')],
scenario=['Start with fictional Engine crew of 2 and Tanker crew of 2; all are in staging.','Reassign Engine crew to mock exterior support; recorder updates board. Give Tanker lead one missing tag at PAR.','Expected response: lead reports one of two confirmed and last known assignment, IC acknowledges discrepancy and follows the department emergency procedure in the tabletop. Close by reconciling all four tags.'],
checks=['Identifies IC, recorder and each crew lead.','Tracks every fictional member and assignment on the board.','Updates the board when a crew changes location/task.','Verifies member presence before stating a PAR.','Promptly reports unconfirmed personnel with known assignment/location.','Reconciles the board and identifies a process improvement.'],
quiz=[('Who is responsible for overall incident accountability?','The incident commander; an accountability recorder can assist and crew leads account for their assigned members.'),('What is more important than giving a fast positive PAR?','An accurate, verified count; never claim someone is accounted for without confirmation.'),('What happens if a member cannot be verified?','Immediately report the discrepancy to Command, provide known information and follow the approved emergency procedure.')],
refs=[('Fresno Fire Department | SOP 203.003a, Personnel Accountability Report','https://documents.fresno.gov/WebLink/edoc/1825608/203.003a%20-%20Personnel%20Accountability%20Report.pdf?dbid=0&repo=LF-Repository'),('FEMA / NDEMU | ICS training by role and incident complexity','https://training.fema.gov/programs/nims-ics-position-specific/icstraining.aspx'),('NFPA 1550 | Emergency Responder Health and Safety (consolidated standards)','https://www.nfpa.org/codes-and-standards/nfpa-1550-standard-development/1550'),MO]),
]
def text(c,x,y,s,size=10,bold=False,color=INK):
    c.setFont('PV-Bold' if bold else 'PV',size);c.setFillColor(H(color));c.drawString(x,y,s)
def wrap(c,x,y,s,width,size=10,leading=14,bold=False,color=INK):
    font='PV-Bold' if bold else 'PV'
    for line in simpleSplit(s,font,size,width):text(c,x,y,line,size,bold,color);y-=leading
    return y
def box(c,x,y,w,h,fill=PALE,stroke=None,r=8):
    c.setFillColor(H(fill));c.setStrokeColor(H(stroke or fill));c.roundRect(x,y,w,h,r,stroke=1,fill=1)
def line(c,x1,y1,x2,y2,color=LINE,width=1,dash=None):
    c.saveState();c.setStrokeColor(H(color));c.setLineWidth(width);c.setLineCap(1)
    if dash:c.setDash(dash)
    c.line(x1,y1,x2,y2);c.restoreState()
def circle(c,x,y,r,fill,stroke=None):
    c.setFillColor(H(fill));c.setStrokeColor(H(stroke or fill));c.circle(x,y,r,fill=1,stroke=1)
def poly(c,pts,fill,stroke=None,sw=1):
    c.setFillColor(H(fill));c.setStrokeColor(H(stroke or fill));c.setLineWidth(sw);p=c.beginPath();p.moveTo(*pts[0])
    for a in pts[1:]:p.lineTo(*a)
    p.close();c.drawPath(p,fill=1,stroke=1)
def arrow(c,x,y,x2,y2,color=GREEN2,dash=None):
    line(c,x,y,x2,y2,color,2,dash)
    a=math.atan2(y2-y,x2-x);l=7
    poly(c,[(x2,y2),(x2-l*math.cos(a-.5),y2-l*math.sin(a-.5)),(x2-l*math.cos(a+.5),y2-l*math.sin(a+.5))],color)
def tag(c,x,y,label='HOLD',color=RED):
    box(c,x,y,57,24,REDPALE,color,4);circle(c,x+7,y+12,2,WHITE,color);text(c,x+13,y+8,label,8,True,color)
def check(c,x,y,col=GREEN2):
    circle(c,x,y,9,PALE,col);line(c,x-4,y,x-1,y-3,col,2);line(c,x-1,y-3,x+5,y+4,col,2)
def cross(c,x,y):
    circle(c,x,y,9,REDPALE,RED);line(c,x-3,y-3,x+3,y+3,RED,2);line(c,x-3,y+3,x+3,y-3,RED,2)
def firefighter(c,x,y,scale=1,vest=GOLD,pose='stand'):
    c.saveState();c.translate(x,y);c.scale(scale,scale)
    # Cartoon PPE exterior orientation: helmet, jacket, gloves, boots. No technique or full PPE claim.
    box(c,-12,16,24,26,vest,INK,5)
    line(c,-11,23,11,23,'#F9DA79',4)
    line(c,-5,16,-7,4,DARK,7);line(c,5,16,7,4,DARK,7)
    box(c,-13,0,12,5,INK,None,2);box(c,2,0,12,5,INK,None,2)
    if pose=='point':
        line(c,11,35,27,31,vest,7);circle(c,28,31,4,INK);line(c,-10,34,-17,21,vest,7);circle(c,-17,20,4,INK)
    elif pose=='carry':
        line(c,-11,35,-18,22,vest,7);line(c,12,35,19,22,vest,7);circle(c,-18,22,4,INK);circle(c,19,22,4,INK)
    else:
        line(c,-11,34,-16,21,vest,7);line(c,11,34,16,21,vest,7);circle(c,-16,20,4,INK);circle(c,16,20,4,INK)
    circle(c,0,48,9,'#DFAE88',INK)
    box(c,-11,52,22,7,GOLD,INK,3);line(c,-15,52,15,52,INK,2)
    c.restoreState()
def truck_top(c,x,y,sc=1):
    c.saveState();c.translate(x,y);c.scale(sc,sc)
    # Plan view with cab on left, compartment body on right.
    for xx in [13,83]:
        box(c,xx,2,15,9,INK,None,3);box(c,xx,53,15,9,INK,None,3)
    box(c,0,10,112,44,RED,INK,7);box(c,4,15,26,34,SKY,DARK,4)
    box(c,34,14,73,36,'#B5C4BF',DARK,5)
    for j in [52,74,94]:line(c,j,15,j,49,WHITE,1.5)
    line(c,3,7,106,7,GOLD,2);line(c,3,57,106,57,GOLD,2)
    c.restoreState()
def truck_side(c,x,y,sc=1):
    c.saveState();c.translate(x,y);c.scale(sc,sc)
    box(c,0,16,128,43,RED,INK,6);poly(c,[(0,16),(0,47),(14,64),(37,64),(45,54),(45,16)],RED,INK)
    box(c,8,44,26,15,SKY,INK,3);box(c,49,23,73,28,GREY,DARK,3)
    for xx in [72,96]:line(c,xx,24,xx,49,GRAY,1)
    for xx in [26,104]:circle(c,xx,16,13,INK);circle(c,xx,16,6,'#AAB9B3',GRAY)
    line(c,4,36,126,36,GOLD,2)
    c.restoreState()
def board(c,x,y,w=100,h=68,incident=False,missing=False,empty=False):
    box(c,x,y,w,h,WHITE,GRAY,5)
    box(c,x+5,y+h-16,w-10,11,GREEN,None,2)
    text(c,x+10,y+h-13,'ACCOUNTABILITY' if incident else 'CHECKLIST',6.1,True,WHITE)
    for i in range(3):
        yy=y+h-25-i*13
        line(c,x+7,yy-4,x+w-7,yy-4,LINE,1)
        if incident and empty:continue
        if incident:
            text(c,x+9,yy-1,['ENG','TNK','IC'][i],6.5,True)
            for j in range(2 if i<2 else 1):
                circle(c,x+w-35+j*13,yy+1,4,RED if missing and i==1 and j==1 else GREEN2)
            if missing and i==1:cross(c,x+w-10,yy+1)
        else:
            box(c,x+9,yy-1,7,7,WHITE,GRAY,1);line(c,x+22,yy+3,x+w-12,yy+3,GRAY,1)
def scba(c,x,y,sc=1):
    c.saveState();c.translate(x,y);c.scale(sc,sc)
    box(c,17,3,54,92,DARK,INK,8)
    # Backplate with broad strap silhouettes; generic illustrative model only.
    box(c,25,13,38,82,'#A5B9B1',INK,18)
    box(c,31,23,26,62,'#D5DDD9',GRAY,12)
    box(c,39,7,10,14,GOLD,INK,3)
    for xx in [12,65]:box(c,xx,8,13,72,'#4C6259',INK,6)
    line(c,24,25,66,25,INK,5);line(c,24,75,66,75,INK,4)
    p=c.beginPath();p.moveTo(46,9);p.curveTo(80,3,88,43,74,68)
    c.setLineWidth(4);c.setStrokeColor(H(INK));c.drawPath(p)
    box(c,73,64,14,18,GREEN2,DARK,3)
    circle(c,81,76,3,WHITE)
    c.restoreState()
def mask(c,x,y,sc=1):
    c.saveState();c.translate(x,y);c.scale(sc,sc)
    poly(c,[(12,2),(0,16),(2,40),(20,53),(38,40),(40,16),(28,2)],DARK,INK)
    poly(c,[(8,36),(20,44),(32,36),(33,20),(20,12),(7,20)],SKY,GRAY)
    circle(c,20,6,6,'#6B7D76',INK)
    for a,b in [((2,37),(-8,44)),((0,15),(-8,10)),((38,37),(48,44)),((39,15),(48,10))]:line(c,*a,*b,GRAY,3)
    c.restoreState()
def gauge(c,x,y):
    circle(c,x,y,24,WHITE,INK);circle(c,x,y,20,SKY,GRAY)
    for a in [30,60,90,120,150]:
        r=math.radians(a);line(c,x+15*math.cos(r),y+15*math.sin(r),x+18*math.cos(r),y+18*math.sin(r),INK,1)
    line(c,x,y,x+10,y+10,GREEN2,2);circle(c,x,y,3,INK);text(c,x-14,y-15,'CHECK',6,True,MUTED)
def cone(c,x,y):
    poly(c,[(x-7,y),(x+7,y),(x,y+20)],GOLD,INK);line(c,x-5,y+6,x+5,y+6,WHITE,2);box(c,x-9,y-2,18,3,INK,None,1)
def hose(c,pts,color=GOLD,sw=6):
    p=c.beginPath();p.moveTo(*pts[0])
    for a in pts[1:]:p.lineTo(*a)
    c.setStrokeColor(H(INK));c.setLineWidth(sw+3);c.setLineJoin(1);c.setLineCap(1);c.drawPath(p)
    c.setStrokeColor(H(color));c.setLineWidth(sw);c.drawPath(p)
    for x,y in [pts[0],pts[-1]]:box(c,x-5,y-4,10,8,GRAY,INK,1)
def person_token(c,x,y,color=GREEN2,txt=''):
    circle(c,x,y,11,WHITE,color);circle(c,x,y+3,4,color);box(c,x-6,y-6,12,6,color,None,3)
    if txt:text(c,x-8,y-20,txt,6.5,True,MUTED)
def diagram(c,unit,step,x,y):
    # Each illustration deliberately schematic and original: no technical valve/control settings or misleading PPE details.
    c.saveState();c.translate(x,y)
    box(c,0,0,250,111,'#F5F8F6',LINE,10)
    line(c,17,13,233,13,LINE,1)
    if unit=='01':
        if step==0:
            truck_side(c,63,21,1);poly(c,[(79,19),(93,19),(93,30)],GOLD,INK);poly(c,[(156,19),(170,19),(156,30)],GOLD,INK)
            firefighter(c,35,19,.8,pose='point');box(c,177,82,54,17,PALE,GREEN2,4);text(c,184,87,'PARKED',7,True,GREEN)
        elif step==1:
            truck_top(c,70,24,1);arrow(c,53,22,53,87);arrow(c,53,87,195,87);arrow(c,195,87,195,24);arrow(c,195,24,57,24);firefighter(c,30,22,.65);text(c,80,94,'360° VISUAL SWEEP',8,True,GREEN)
        elif step==2:
            truck_side(c,19,29,1.1);firefighter(c,173,17,.9,pose='point');board(c,191,39,49,65)
        else:
            board(c,27,25,106,72);tag(c,142,30,'HOLD');firefighter(c,217,20,.75);cross(c,170,75)
    elif unit=='02':
        if step==0:
            scba(c,59,7,1);mask(c,169,29,.9);line(c,35,81,72,75,BLUE,1.5);text(c,16,84,'PACK',8,True,BLUE);text(c,165,88,'FACEPIECE',8,True,BLUE)
        elif step==1:
            scba(c,72,6,1);mask(c,178,27,.75);circle(c,85,68,15,WHITE,RED);line(c,96,57,112,41,RED,3);line(c,80,62,90,75,RED,2);cross(c,216,91);text(c,13,91,'VISUAL ONLY',8,True,GREEN)
        elif step==2:
            gauge(c,71,58);box(c,132,22,89,70,WHITE,GRAY,6);text(c,145,78,'MODEL ID',8,True,GREEN);line(c,143,62,207,62,GRAY);line(c,143,48,207,48,GRAY);line(c,143,34,207,34,GRAY);arrow(c,99,58,130,58,BLUE);text(c,15,14,'Use the exact model manual',8,True,MUTED)
        else:
            scba(c,38,5,.85);tag(c,111,57,'HOLD');board(c,169,28,61,71);arrow(c,112,35,168,35,BLUE);cross(c,141,88)
    elif unit=='03':
        if step==0:
            for xx in [28,218]:cone(c,xx,25);cone(c,xx,82)
            hose(c,[(42,34),(86,34),(86,49),(42,49),(42,65),(86,65),(86,81)],sw=5);arrow(c,103,58,190,58);text(c,153,75,'FINISH',8,True,GREEN)
        elif step==1:
            hose(c,[(28,25),(54,25),(54,30),(91,30),(110,34),(151,34),(196,34)],sw=5)
            firefighter(c,89,43,.75,pose='carry');firefighter(c,193,43,.75,pose='carry');arrow(c,142,92,208,92);text(c,75,16,'SUPPORT',7,True,MUTED);text(c,175,16,'LEAD',7,True,MUTED)
        elif step==2:
            hose(c,[(27,39),(72,39),(104,68),(135,68),(119,54),(173,54),(221,54)],sw=5);circle(c,127,60,19,WHITE,RED);line(c,120,55,134,67,RED,2);line(c,134,55,120,67,RED,2);text(c,17,89,'INSPECT ENTIRE LINE',8,True,GREEN)
        else:
            hose(c,[(40,36),(82,36),(82,51),(40,51),(40,67),(82,67),(82,83)],sw=5);check(c,101,70);tag(c,158,44,'HOLD');circle(c,182,80,14,WHITE,RED);line(c,175,76,188,85,RED,2);text(c,19,19,'SERVICEABLE',8,True,GREEN);text(c,156,19,'SUSPECT',8,True,RED)
    elif unit=='04':
        if step==0:
            board(c,86,22,111,76,True,empty=True);firefighter(c,46,19,.9,pose='point');text(c,18,91,'COMMAND',8,True,GREEN)
        elif step==1:
            board(c,16,21,112,78,True);box(c,150,61,82,34,SKY,BLUE,5);text(c,158,84,'STAGING',8,True,BLUE);person_token(c,170,72);person_token(c,206,72);box(c,150,18,82,34,PALE,GREEN2,5);text(c,157,41,'SUPPORT',8,True,GREEN);person_token(c,173,29);person_token(c,206,29);arrow(c,132,55,147,55,BLUE)
        elif step==2:
            person_token(c,49,58,GREEN2,'A');person_token(c,82,58,GREEN2,'B');check(c,65,86);arrow(c,105,57,150,57);board(c,153,22,83,78,True);text(c,15,20,'2 OF 2 CONFIRMED',8,True,GREEN)
        else:
            person_token(c,48,59,GREEN2,'A');circle(c,85,59,11,REDPALE,RED);text(c,81,55,'?',10,True,RED);cross(c,65,86);arrow(c,104,57,147,57,RED);board(c,151,22,82,78,True,True);text(c,15,20,'REPORT THE GAP',8,True,RED)
    c.restoreState()
def base(c,co,typ,page,total):
    c.setFillColor(H('#F7FAF8'));c.rect(0,0,612,792,stroke=0,fill=1)
    c.setFillColor(H(GREEN));c.rect(0,743,612,49,stroke=0,fill=1)
    text(c,37,769,'PEACE VALLEY - WHITE CHURCH',11,True,WHITE);text(c,37,754,'FIRE DEPARTMENT  /  TRAINING DIVISION',8,False,'#DFEEE5')
    text(c,466,769,'PVWC-'+co['id'],11,True,WHITE);text(c,466,754,'REV. 2027-01',8,False,'#DFEEE5')
    line(c,36,36,576,36,LINE,1)
    text(c,36,22,typ+'  |  Local training draft - instructor review required',7.3,False,MUTED);text(c,531,22,f'{page} / {total}',7.3,True,GREEN)
def title(c,title,sub,y=716):
    text(c,36,y,title,25,True,GREEN);return wrap(c,37,y-23,sub,538,11,14,False,MUTED)-6
def heading(c,y,label):
    text(c,36,y,label,13,True,GREEN);return y-19
def bullets(c,y,items,size=10.5,width=510):
    for item in items:
        circle(c,41,y+3,2.5,GREEN2);y=wrap(c,51,y,item,width,size,14,False,INK)-5
    return y
def banner(c,y,label,body,fill=REDPALE,col=RED):
    lines=simpleSplit(body,'PV',10,514);h=30+len(lines)*13
    box(c,36,y-h,540,h,fill,col,8);text(c,49,y-17,label,10,True,col)
    wrap(c,49,y-32,body,514,10,13,False,INK);return y-h-14
def refs(c,y,co,compact=False):
    y=heading(c,y,'Professional references')
    for label,url in co['refs']:
        lines=simpleSplit(label,'PV',8.4,518)
        for ln in lines:
            text(c,44,y,ln,8.4,False,BLUE)
            w=pdfmetrics.stringWidth(ln,'PV',8.4)
            c.linkURL(url,(44,y-2,44+w,y+10),relative=0,thickness=0);y-=11
        y-=3
    return y
def visuals(c,co,kind,page,total):
    base(c,co,kind,page,total)
    y=title(c,co['title'],co['subtitle'])
    y=wrap(c,36,y-3,co['goal'],540,11,15,False,INK)-6
    y=banner(c,y,'TRAINING BOUNDARY',co['scope'])
    # Four uniform storyboards; image and text on each separate card.
    top=y; w=264;h=204; gap=12
    for i,(a,b) in enumerate(co['panels']):
        row,col=divmod(i,2);x=36+col*(w+12);yt=top-row*(h+gap)
        box(c,x,yt-h,w,h,WHITE,LINE,10);circle(c,x+17,yt-20,11,GREEN);text(c,x+13.4,yt-24,str(i+1),10,True,WHITE)
        text(c,x+34,yt-24,a,11,True,GREEN)
        diagram(c,co['id'],i,x+7,yt-148)
        wrap(c,x+12,yt-164,b,w-24,9.3,12,False,INK)
    bottom=top-2*h-gap
    if bottom<54:raise ValueError((co['id'],'visuals overflow',bottom))
    text(c,36,bottom-14,'Illustrations are schematic teaching aids, not manufacturer-specific procedures.',8,False,MUTED)
    c.showPage()
def member_steps(c,co):
    base(c,co,'MEMBER HANDOUT',2,2);y=title(c,'Practice sequence','Complete each step under instructor supervision.')
    for i,(a,b) in enumerate(co['steps']):
        lines=simpleSplit(b,'PV',9.7,500);hh=25+len(lines)*12
        box(c,36,y-hh,540,hh,WHITE,LINE,6);circle(c,52,y-15,9,GREEN);text(c,49,y-18.5,str(i+1),8.7,True,WHITE)
        text(c,68,y-16,a,10.2,True,GREEN);wrap(c,68,y-29,b,495,9.7,12,False,INK);y-=hh+5
    y-=14;y=heading(c,y,'Knowledge check')
    for q,_ in co['quiz']:y=wrap(c,44,y,q,522,9.3,12,False,INK)-3
    y-=3;y=refs(c,y,co)
    if y<46:raise ValueError((co['id'],'member page overflow',y))
    c.showPage()
def instructor_plan(c,co):
    base(c,co,'INSTRUCTOR GUIDE',1,4);y=title(c,co['title'],co['subtitle'])
    # program facts
    for i,(lab,val) in enumerate([('DURATION',str(co['mins'])+' min'),('FORMAT',co['mode']),('DELIVERY','Instructor-led')]):
        x=36+i*180
        box(c,x,y-45,172,45,PALE,LINE,6);text(c,x+10,y-15,lab,7,True,MUTED);text(c,x+10,y-33,val,10.4,True,GREEN)
    y-=66;y=heading(c,y,'Learning outcomes');y=bullets(c,y,co['objectives'],10)
    y=heading(c,y-5,'Equipment and preparation');y=bullets(c,y,co['equipment'],9.6)
    y=heading(c,y-2,'Lesson schedule')
    for i,(mins,detail) in enumerate(co['timeline']):
        fill=WHITE if i%2 else PALE;box(c,36,y-19,540,20,fill,None,3)
        text(c,46,y-13,mins+' min',9,True,GREEN);text(c,110,y-13,detail,9.6,False,INK);y-=23
    y-=14;y=heading(c,y,'Safety and limitations')
    y=bullets(c,y,co['safety'],9.7)
    y=banner(c,y-1,'BEFORE DELIVERY','Verify current PVWC SOPs, equipment manuals, member eligibility, instructor competency and applicable adopted requirements. This local lesson is not state certification or an operational authorization.',PALE,GREEN)
    if y<43:raise ValueError((co['id'],'instructor plan overflow',y))
    c.showPage()
def instructor_steps(c,co):
    base(c,co,'INSTRUCTOR GUIDE',3,4);y=title(c,'Teaching procedure','Explain, demonstrate, allow supervised practice, then evaluate.')
    for i,(a,b) in enumerate(co['steps']):
        lines=simpleSplit(b,'PV',10,500);hh=28+len(lines)*13
        box(c,36,y-hh,540,hh,WHITE,LINE,8);circle(c,53,y-17,10,GREEN);text(c,50,y-21,str(i+1),9,True,WHITE)
        text(c,70,y-18,a,11,True,GREEN);wrap(c,70,y-32,b,492,10,13,False,INK);y-=hh+6
    y-=13;y=heading(c,y,'Scenario injects')
    y=bullets(c,y,co['scenario'],9.5)
    y=banner(c,y,'STOP RULE','Any unsafe act, loss of equipment control, unapproved operation, loss of accountability or departure from the drill boundary stops practice. Correct and re-demonstrate before a retry.',REDPALE,RED)
    if y<43:raise ValueError((co['id'],'instructor steps overflow',y))
    c.showPage()
def instructor_eval(c,co):
    base(c,co,'INSTRUCTOR GUIDE',4,4);y=title(c,'Competency check','Instructor observes each task; mark complete or needs practice.')
    text(c,36,y,'Member / Unit: __________________________    Date: ______________',10);y-=22
    text(c,36,y,'Instructor: ______________________________    Attempt:  1  /  2',10);y-=17
    box(c,36,y-24,540,24,GREEN,None,5);text(c,47,y-15,'OBSERVABLE PERFORMANCE',9,True,WHITE);text(c,448,y-15,'COMPLETE',7,True,WHITE);text(c,516,y-15,'RETRY',7,True,WHITE);y-=25
    for i,criterion in enumerate(co['checks']):
        lines=simpleSplit(criterion,'PV',9.5,387);h=max(34,13*len(lines)+14)
        box(c,36,y-h,540,h,WHITE if i%2 else PALE,LINE,4)
        wrap(c,46,y-15,criterion,387,9.5,13)
        box(c,471,y-h/2-6,12,12,WHITE,GRAY,2);box(c,532,y-h/2-6,12,12,WHITE,GRAY,2)
        y-=h+3
    y-=14;y=wrap(c,36,y,'Local result: all tasks complete and no safety-stop violation = complete for this exercise only. If not, coach, repeat and record the member as needing practice. Attendance and assessed competency are different.',540,9,12,False,INK)-5
    text(c,36,y,'Instructor signature: ___________________________  Result: _______________',9);y-=21
    y=heading(c,y,'Knowledge check - answer key')
    for q,a in co['quiz']:
        y=wrap(c,36,y,q,540,9.2,12,True,GREEN)-1;y=wrap(c,44,y,a,520,9.1,12,False,INK)-4
    y=refs(c,y-1,co)
    y=wrap(c,36,y-3,'After class: enter the session in Training Records with the actual date, instructor, duration and attending members. Keep this signed evaluation with department training files.',540,8.5,11,False,MUTED)
    if y<43:raise ValueError((co['id'],'instructor eval overflow',y))
    c.showPage()
docs=[]
for co in COURSES:
    for kind in ['material','guide']:
        suffix='member' if kind=='material' else 'instructor'
        file=f"PVWC-{co['id']}-{co['slug']}-{suffix}.pdf";path=OUT/file
        c=canvas.Canvas(str(path),pagesize=letter,pageCompression=1)
        c.setTitle(co['title']+' | '+('Member Handout' if kind=='material' else 'Instructor Guide'));c.setAuthor('Peace Valley - White Church Fire Department');c.setSubject('Instructor-supervised local training draft')
        if kind=='material':visuals(c,co,'MEMBER HANDOUT',1,2);member_steps(c,co)
        else:instructor_plan(c,co);visuals(c,co,'INSTRUCTOR GUIDE',2,4);instructor_steps(c,co);instructor_eval(c,co)
        c.save()
        docs.append(dict(id=str(uuid.uuid5(uuid.NAMESPACE_URL,"pvwc-training:"+file)),title=f"PVWC-{co['id']} | {co['title']} - "+("Member Handout" if kind=='material' else "Instructor Guide"),category=co['cat'],kind=kind,file=file,size=path.stat().st_size,createdAt='2027-01-02T00:00:00.000Z',bundled=True,minutes=co['mins'],courseTitle=co['title'],visualFile=f"PVWC-{co['id']}-{co['slug']}-visual.gif"))
(OUT/'catalog.json').write_text(json.dumps(docs,indent=2)+'\n')
print('Built',len(docs),'PDFs;',sum(d['size'] for d in docs),'bytes')

# An intentional four-frame motion storyboard. Each step has a distinct illustration
# and remains on screen long enough to read. A printable still version is in each PDF.
import subprocess, tempfile
from PIL import Image
with tempfile.TemporaryDirectory() as work:
    work=Path(work)
    for co in COURSES:
        src=work/(co['id']+'.pdf');c=canvas.Canvas(str(src),pagesize=(500,312),pageCompression=1)
        for i,(label,caption) in enumerate(co['panels']):
            c.setFillColor(H('#F7FAF8'));c.rect(0,0,500,312,stroke=0,fill=1)
            c.setFillColor(H(GREEN));c.rect(0,275,500,37,stroke=0,fill=1)
            text(c,17,288,'PVWC TRAINING | '+co['title'].upper(),10,True,WHITE)
            circle(c,26,252,13,GREEN);text(c,22,247,str(i+1),12,True,WHITE)
            text(c,47,247,label,16,True,GREEN)
            c.saveState();c.translate(17,48);c.scale(1.86,1.57);diagram(c,co['id'],i,0,0);c.restoreState()
            box(c,17,6,466,38,WHITE,LINE,5)
            wrap(c,26,31,caption,446,10.2,12.4,False,INK)
            for j in range(4):circle(c,458+j*9,255,2.7,GREEN if j==i else LINE)
            c.showPage()
        c.save()
        prefix=work/(co['id']+'-frame')
        subprocess.run(['pdftoppm','-r','90','-png',str(src),str(prefix)],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        frames=[Image.open(fp).convert('RGB').quantize(colors=128) for fp in sorted(work.glob(co['id']+'-frame-*.png'))]
        assert len(frames)==4
        frames[0].save(OUT/f"PVWC-{co['id']}-{co['slug']}-visual.gif",save_all=True,append_images=frames[1:],duration=3400,loop=0,disposal=2,optimize=True)
