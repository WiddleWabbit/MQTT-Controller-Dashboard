# Summary
We are going to build a dashboard, essentially for controlling the viewing of my backyard irrigation, water tanks and pump/s. It will need to work on phone or web. The dashboard itself will run on a raspberry pi, and actually command things by sending MQTT commands, and it will receive MQTT data from controllers. The controllers are essentially custom built and have modules plugged into them. The controller controls the modules based on the MQTT commands recieved from our dashboard. 

# Controllers and MQTT:
There are 4 slots on each controller for different modules to cover pump control, solenoid control and sensors. The raspberry pi will run mosquitto which the dashboard will integrate with in order to send commands and receive information, status's etc via MQTT. A sensor module will have multiple sensors, a solenoid module will control multiple solenoids and a pump module will turn on and off a single pump. Sensor readings will be received periodically (topic: {CONTROLLERID}/slot/{N}/sensor/{M} value:connected <value> OR disconnected OR unavailable), solenolids status's will be received periodically (topic: {CONTROLLERID}/slot/{N}/solenoid/{M} value:on OR off OR disconnected OR unavailable), and pump status will be received periodically (topic: {CONTROLLERID}/slot/{N}/pump value: on OR off OR fault OR unavailable). Commands go out under topics, {CONTROLLERID}/pump, {CONTROLLERID}/solenoids, and {CONTROLLERID}/sensor/read. The actual commands will be very simple, they start with the referred to slot number then command/s. For solenoids this would be 1 on on off off, for a command for slot 1 (assuming solenoid module on this slot) turning solenoid 1 and 2 on and 3 and 4 off. For pump modules this would look like 2 on, for a command for slot 2 (assuming a pump module is plugged in here), turning the pump on. The pump commands will support on, off, and reset. Reset is only used to reset the pump in the event of a fault and requires manual triggering.  Any commands going out will basically repeat the desired state every minute. As modules are plugged in etc on the controller the controller will publish slot states on topic {CONTROLLERID}/slot/N (slots and other MQTT topic numbers are 1 based, starting at 1 not 0) with a value of state type address, address only being there if fully connected. For example Online Sensor addr=0x10 or Fault Nack. States are Empty, Debouncing, Enumerating, Online, Unsupported or Fault.

# Dashboard:
The dashboard itself will generally be a multi-panel layout centralised around an isometric map.

## Isometric Map & Builder
The central overview / status / homepage will be an interactive digital twin isometric map of the backyard or area. Simple enough it doesn't need a real loading bar or anything. Essentially if logged in the user can press a little edit button to build the environment and add components. 
Components are premade and simply drag and droppable. Components are all simple and blocky, not full proper 3d models. Components can be set to be essentially either decorative, plant, a water tank, pump, solenoid/s or controller and will have a front. It would probably be easiest if some components can be resized / made longer. I.e simple box that can be lengthened shortened or made taller / shorter etc.
Different component types will have basic animations / very slight colour changes based on what they are etc. I.e. A water tank will show how much water is in it, a pump pulse slightly when on, etc. Selecting a controller will show what it's linked to. 

## Pages
There will be pages for main view/homepage, water tank/s, solenoid/s, pump/s, controller/s, reports and schedules. 
Each page (except the reports & schedules pages) will essentially centre the view on one of the relevant component/s, making it fill the view from a front on view instead of the normal angled top view. If there is more than one component of that type, then there are arrows to swap between them. It would be nice if we could animatedly move between them, and zoom in/fly when swapping from home to one of these views.
Configurations, data panels, history, and information will be available on each relevant page. 
For example each water tank can be named, given a capacicity etc. 
A controller will be given an overall id / mqtt topic, and linked to what that controller controls. For example we may add 3 water tanks, a solenoid box controlling 4 solenoids, a pump and a controller. The controller will be given it's topic, and linked to all 3 tanks with the sensors on one of it's modules, the four solenoids via one of it's other modules, and the pump via another of it's modules. The reported information, slots, and numbers will all display on the configuration / page for the controller. The user should basically be able to link the components based on what the dashboard detects on the MQTT feed. 
The schedules page will be used to schedule zones (solenoids) watering via basically turning the relevant solenoids on and then the pump on, and then everything off again at the set times. 

## Reporting
We will be adding reporting. We'll be tracking data over time in our database including all our incoming sensor readings, states of things etc.

# Notes/Future Provisions:
We will make provision for weather control, knowing the weather via an API and adjusting schedules accordingly, display adjustments according to the weather. 
We will make provision for the isometric view to adjust based on the local time i.e. day / night, position of sun and sunrise / sunset.

# Styling:
Visual style is a clean, modern flat UI design. Colour wise dominated by clean neutral grays and whites. Accents are vibrant royal colours though. Other key notes: Data visualization, complex information architecture, professional digital dashboard, flat UI design, efficient, analytical.