import express from "express"
import cors from "cors"
import 'dotenv/config'
import { MongoClient, ObjectId } from 'mongodb';
import { Stripe } from "stripe"


const stripe = new Stripe(process.env.STRIPE_SECRET_KEY)


const app = express()
const PORT = process.env.PORT || 3001

app.use(express.json())
app.use(cors())

const client = new MongoClient(process.env.BETTER_AUTH_DB_URI);


export async function connectToMongoDB() {
  try {
    await client.connect();
    console.log("You successfully connected to MongoDB!");
    return client;
  } catch (err) {
    console.dir(err);
  }
}

const connectedDB = await connectToMongoDB()
const db = connectedDB.db('hire-loop-app')
const users = db.collection("user")
const sessions = db.collection("session")
const jobs = db.collection("jobs")
const application = db.collection("application")
const payment = db.collection("payments")


const verifyToken = async(req, res, next) => {
  const authHeader = req.headers.authorization;

  if (!authHeader) {
    return res.status(401).send({
      message: "Unauthorized",
    });
  }

  const token = authHeader.split(" ")[1];

  if (!token) {
    return res.status(401).send({
      message: "Unauthorized",
    });
  }


  const query = {token}

  const session = await sessions.findOne(query)
  if(!session){
     return res.status(401).send({
      message: "Unauthorized",
    });
  }

  const userId = session.userId

  const userQuery = {_id : new ObjectId(userId)}
  const user = await users.findOne(userQuery)
  if(!user){
     return res.status(401).send({
      message: "Unauthorized",
    });
  }

  req.user = user



  next();
};



const verifySeeker = async(req, res, next) => {

  if(req.user.role !== "seeker"){ 
     return res.status(403).send({
      message: "Forbiden",
    });
  }

  next()
}


const verifyRecruiter = async(req, res, next) => {

  if(req.user.role !== "recruiter") {
     return res.status(403).send({
      message: "Forbiden",
    });
  }

  next()
}


const verifyAdmin = async(req, res, next) => {

  if(req.user.role !== "admin"){
    return res.status(403).send({
      message: "Forbiden",
    });
  }

  next()
}
app.get("/", (req, res) => {
    res.send("Hello world")
})


app.get("/users", verifyToken, verifyAdmin, async (req, res) => {
    const result = await users.find().toArray()
    res.send(result)
})

app.post("/jobs", verifyToken, verifyRecruiter, async (req, res) => {

    const jobData = req.body

    const result = await jobs.insertOne(jobData)
    res.send(result)
})



app.get("/jobs", async (req, res) => {
  const query = {};

  // Filter by job type
  if (req.query.jobType) {
    query.jobType = req.query.jobType;
  }else if (req.query.category) {
    query.category = req.query.category;
  }

  // Filter by remote status
  

  // Search across multiple fields
  if (req.query.search) {
    query.$or = [
      { title: { $regex: req.query.search, $options: "i" } },
      { category: { $regex: req.query.search, $options: "i" } },
      { location: { $regex: req.query.search, $options: "i" } },
      { responsibilities: { $regex: req.query.search, $options: "i" } },
    ];
  }

  const result = await jobs.find(query).toArray();

  res.send(result);
});


app.get("/recuritor-jobs", async(req, res) => {

  const query = {}
  if(req.query.recruiterId){
    query.recruiterId = req.query.recruiterId
  }

  const result = await jobs.find(query).toArray()
  res.send(result)
})


app.get("/recuritor-jobs/count", async(req, res) => {

  const query = {}

  if(req.query.recruiterId){
    query.recruiterId = req.query.recruiterId
  }

  const result = await jobs.countDocuments(query)
  res.send({count : result})
})


app.get("/jobs/:id", async (req, res) => {

    const id = req.params.id

   const result = await jobs.findOne({_id : new ObjectId(id)})
    res.send(result)
})


app.patch("/jobs/:id", async (req, res) => {
  const { id } = req.params;

  const updatedJob = req.body;

  const result = await jobs.updateOne(
    { _id: new ObjectId(id) },
    { $set: updatedJob }
  );

  res.send(result);
});


app.delete("/jobs/:id", async (req, res) => {

    const id = req.params.id
    const result = await jobs.deleteOne({_id : new ObjectId(id)})
    res.send(result)
})



app.post("/applications", verifyToken, verifySeeker, async(req, res) => {
  const data = req.body

  const result = await application.insertOne(data)
  res.send(result)
})


app.patch("/applications/:id", async(req, res) => {
  const id = req.params.id

  const query = {_id : new ObjectId(id)}

  const updatedDoc = {
    $set : {
      status : req.body.status
    }
  }

  const result = await application.updateOne(query, updatedDoc)
  res.send(result)
})


app.get("/applications", verifyToken, async (req, res) => {

  
  const query = {}

  if(req.query.userId){
    query.userId = req.query.userId
  }


  if(req.query.jobId){

    const jobQuery = {_id : new ObjectId(req.query.jobId)}
    const job = await jobs.findOne(jobQuery)

    if(job.recruiterId !== req.user._id.toString() && req.user.role !== "admin"){
      res.status(403).send({message : "Forbiden"})
    }
    query.jobId = req.query.jobId
  }

  const cursor = application.find(query)
  const result = await cursor.toArray()
  res.send(result)
})



app.get("/applications/count", async (req, res) => {

  const query = {}

  if(req.query.userId){
    query.userId = req.query.userId
  }

  const result = await application.countDocuments(query)
  res.send({count: result})
})



// payment api

app.post("/payment/checkout-verify", async (req, res) => {
  try {
    const { sessionId } = req.body;

    if (!sessionId) {
      return res.status(400).send({
        success: false,
        message: "Session ID is required",
      });
    }

    const session =
      await stripe.checkout.sessions.retrieve(sessionId);

    const {
      id,
      status,
      amount_total,
      customer_email,
      metadata,
      payment_status,
      payment_intent,
    } = session;

    if (status !== "complete" || payment_status !== "paid") {
      return res.send({
        success: false,
        message: "Payment verification failed",
      });
    }

    // Check if payment already exists
    const existingPayment = await payment.findOne({
      sessionId: id,
    });

    if (existingPayment) {
      return res.send({
        success: true,
        alreadyVerified: true,
        message: "Payment already verified",
      });
    }

    const paymentData = {
      sessionId: id,
      status,
      amount_total,
      customer_email,
      userId: metadata.userId,
      payment_status,
      payment_intent,
      payment_date: new Date(),
    };

    // Insert payment
    const result = await payment.insertOne(paymentData);

    // Update user premium status
    const updateResult = await users.updateOne(
      {
        _id: new ObjectId(metadata.userId),
      },
      {
        $set: {
          premium: true,
        },
      }
    );

    return res.send({
      success: true,
      result,
      updateResult,
    });
  } catch (error) {
    console.error("Payment verification error:", error);

    return res.status(500).send({
      success: false,
      message: "Payment verification failed",
    });
  }
});



app.post("/payment/recruiter-checkout-verify", async (req, res) => {
  try {
    const { sessionId } = req.body;

    if (!sessionId) {
      return res.status(400).send({
        success: false,
        message: "Session ID is required",
      });
    }

    const session =
      await stripe.checkout.sessions.retrieve(sessionId);

    const {
      id,
      status,
      amount_total,
      customer_email,
      metadata,
      payment_status,
      payment_intent,
    } = session;

    if (status !== "complete" || payment_status !== "paid") {
      return res.send({
        success: false,
        message: "Payment verification failed",
      });
    }

    // Check if payment already exists
    const existingPayment = await payment.findOne({
      sessionId: id,
    });

    if (existingPayment) {
      return res.send({
        success: true,
        alreadyVerified: true,
        message: "Payment already verified",
      });
    }

    const paymentData = {
      sessionId: id,
      status,
      amount_total,
      customer_email,
      userId: metadata.userId,
      payment_status,
      payment_intent,
      payment_date: new Date(),
    };

    // Insert payment
    const result = await payment.insertOne(paymentData);

    // Update user premium status
    const updateResult = await users.updateOne(
      {
        _id: new ObjectId(metadata.recruiterId),
      },
      {
        $set: {
          premium: true,
        },
      }
    );

    return res.send({
      success: true,
      result,
      updateResult,
    });
  } catch (error) {
    console.error("Payment verification error:", error);

    return res.status(500).send({
      success: false,
      message: "Payment verification failed",
    });
  }
});







app.get("/user/:id/premium", async(req, res) => {

  const id = req.params.id

  const query = {_id : new ObjectId(id)}

  const result = await users.findOne(query, {projection : {premium : 1}})

  res.send(result)
})


app.patch("/user/:id/role", verifyToken, verifyAdmin, async(req, res) => {

  const id = req.params.id

  const query = {_id : new ObjectId(id)}

  const updatedDoc = {
    $set : {
      role : req.body.role
    }
  }

  const result = await users.updateOne(query,updatedDoc)

  res.send(result)
})




app.listen(PORT, () => {
    console.log("app is running on port", PORT)
})

export default app
