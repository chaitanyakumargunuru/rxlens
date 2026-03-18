# backend.py
import torch
from transformers import AutoProcessor, AutoModelForCausalLM
from PIL import Image
import io
import asyncio
import httpx
from fastapi import FastAPI, UploadFile, File
from fastapi.middleware.cors import CORSMiddleware
import uvicorn
import datetime
import uuid

# LangChain & Pydantic Imports
from pydantic import BaseModel, Field
from typing import List, Optional
from langchain_ollama import ChatOllama

app = FastAPI(title="RxLens OCR & DDI API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ==========================================
# 1. INITIALIZE FLORENCE-2
# ==========================================
model_id = "microsoft/Florence-2-base"
device = "cuda" if torch.cuda.is_available() else "cpu"
torch_dtype = torch.float16 if torch.cuda.is_available() else torch.float32

print(f"Loading Florence-2 on {device}...")
model = AutoModelForCausalLM.from_pretrained(model_id, torch_dtype=torch_dtype, trust_remote_code=True).to(device)
processor = AutoProcessor.from_pretrained(model_id, trust_remote_code=True)
model.eval()


# ==========================================
# 2. INITIALIZE OLLAMA & SCHEMA
# ==========================================
class Medication(BaseModel):
    drug_name: str = Field(description="The name of the medicine (e.g., Crocin, Cetrizine)")
    dosage: str = Field(description="The strength or amount (e.g., 650mg, 10mg, 1 gram)")
    frequency: str = Field(description="How often to take it (e.g., once a day, SOS, 3 times a day)")
    duration: Optional[str] = Field(description="How long to take the medicine (e.g., 5 days, 1 week)", default=None)


class PrescriptionData(BaseModel):
    doctor_name: Optional[str] = Field(description="Name of the doctor")
    hospital_name: Optional[str] = Field(description="Name of the hospital or clinic")
    patient_name: Optional[str] = Field(description="Name of the patient, if visible")
    medications: List[Medication] = Field(description="List of all prescribed medicines")


print("Initializing local Llama 3.2 for structured extraction...")
local_llm = ChatOllama(model="llama3.2", temperature=0, format="json")
structured_llm = local_llm.with_structured_output(PrescriptionData)

# ==========================================
# NEW: IN-MEMORY HISTORY CACHE
# ==========================================
# This will store previous scans as long as the server is running.
scan_history_cache = []


@app.get("/history")
async def get_history():
    """Returns the cached history of processed prescriptions."""
    return {"history": scan_history_cache}


# ==========================================
# 3. ASYNC HELPERS: DDI & GENERIC NAMES
# ==========================================
async def check_drug_interactions(drug_names: list, client: httpx.AsyncClient) -> list:
    if len(drug_names) < 2:
        return ["Not enough recognized drugs to check interactions."]

    rxcuis = []
    tasks = [client.get(f"https://rxnav.nlm.nih.gov/REST/drugs.json?name={drug}") for drug in drug_names]
    responses = await asyncio.gather(*tasks, return_exceptions=True)

    for res in responses:
        if isinstance(res, httpx.Response) and res.status_code == 200:
            data = res.json()
            if "drugGroup" in data and "conceptGroup" in data["drugGroup"]:
                for group in data["drugGroup"]["conceptGroup"]:
                    if "conceptProperties" in group:
                        rxcuis.append(group["conceptProperties"][0]["rxcui"])
                        break

    if len(rxcuis) < 2:
        return ["No interactions found (could not map enough drugs to NIH database)."]

    rxcui_string = "+".join(rxcuis)
    inter_res = await client.get(f"https://rxnav.nlm.nih.gov/REST/interaction/list.json?rxcuis={rxcui_string}")

    interactions = []
    if inter_res.status_code == 200:
        data = inter_res.json()
        if "fullInteractionTypeGroup" in data:
            for group in data["fullInteractionTypeGroup"]:
                for interaction in group["fullInteractionType"]:
                    for min_concept in interaction["interactionPair"]:
                        interactions.append(min_concept["description"])

    return interactions if interactions else ["No known interactions found between these drugs."]


async def get_generic_names(drug_names: list, client: httpx.AsyncClient) -> dict:
    """Finds the active ingredient (generic name) for given brand drugs."""
    generics = {}
    for drug in drug_names:
        generics[drug] = "Unknown / Not found"
        # 1. Get RxCUI
        res = await client.get(f"https://rxnav.nlm.nih.gov/REST/drugs.json?name={drug}")
        if res.status_code == 200:
            data = res.json()
            rxcui = None
            if "drugGroup" in data and "conceptGroup" in data["drugGroup"]:
                for group in data["drugGroup"]["conceptGroup"]:
                    if "conceptProperties" in group:
                        rxcui = group["conceptProperties"][0]["rxcui"]
                        break

            # 2. If RxCUI found, get the Ingredient (IN)
            if rxcui:
                in_res = await client.get(f"https://rxnav.nlm.nih.gov/REST/rxcui/{rxcui}/related.json?tty=IN")
                if in_res.status_code == 200:
                    in_data = in_res.json()
                    if "relatedGroup" in in_data and "conceptGroup" in in_data["relatedGroup"]:
                        for cg in in_data["relatedGroup"]["conceptGroup"]:
                            if cg.get("tty") == "IN" and "conceptProperties" in cg:
                                generics[drug] = cg["conceptProperties"][0]["name"].capitalize()
                                break
    return generics


# ==========================================
# 4. MAIN API ENDPOINT
# ==========================================
@app.get("/health")
async def health_check():
    return {"status": "ok", "message": "RxLens API is online."}


@app.post("/process-prescription")
async def process_prescription(file: UploadFile = File(...)):
    image_bytes = await file.read()
    image = Image.open(io.BytesIO(image_bytes)).convert("RGB")

    # --- Step A: Run Florence-2 OCR ---
    task_prompt = "<OCR_WITH_REGION>"
    inputs = processor(text=task_prompt, images=image, return_tensors="pt").to(device, torch_dtype)

    with torch.no_grad():
        generated_ids = model.generate(input_ids=inputs["input_ids"], pixel_values=inputs["pixel_values"],
                                       max_new_tokens=2048, num_beams=3)

    generated_text = processor.batch_decode(generated_ids, skip_special_tokens=False)[0]
    parsed_answer = processor.post_process_generation(generated_text, task=task_prompt,
                                                      image_size=(image.width, image.height))

    # --- Step B: Format OCR Output into Text Lines ---
    ocr_data = parsed_answer.get("<OCR_WITH_REGION>", {})
    labels = ocr_data.get("labels", [])
    quad_boxes = ocr_data.get("quad_boxes", [])
    clean_labels = [str(label).replace('</s>', '').replace('<s>', '').strip() for label in labels]

    word_regions = []
    for label, qbox in zip(clean_labels, quad_boxes):
        if not label or len(qbox) != 8: continue
        xs, ys = qbox[0::2], qbox[1::2]
        x, y = min(xs), min(ys)
        word_regions.append({"text": label, "bbox": [x, y, max(xs) - x, max(ys) - y]})

    lines = []
    if word_regions:
        word_regions.sort(key=lambda r: r["bbox"][1])
        current_line, current_y, line_tolerance = [word_regions[0]], word_regions[0]["bbox"][1], 15
        for region in word_regions[1:]:
            y = region["bbox"][1]
            if abs(y - current_y) <= line_tolerance:
                current_line.append(region)
            else:
                current_line.sort(key=lambda r: r["bbox"][0])
                lines.append(" ".join(r["text"] for r in current_line))
                current_line, current_y = [region], y
        if current_line:
            current_line.sort(key=lambda r: r["bbox"][0])
            lines.append(" ".join(r["text"] for r in current_line))

    formatted_text = "\n".join(lines)

    # --- Step C: Structure Data with Local LLM (Ollama) ---
    # --- Step C: Structure Data with Local LLM (Ollama) ---
    try:
        print("Sending OCR text to local Llama 3.2 for structuring...")

        # Notice we kept all your great instructions, but removed the hardcoded JSON format at the bottom
        prompt = f"""
            You are an expert medical prescription information extractor.
            Your task is to analyze OCR text obtained from a scanned doctor's prescription and extract structured information.

            The OCR text may contain:
            - spelling mistakes
            - broken words
            - random characters
            - duplicated fragments
            - misordered lines

            Carefully interpret the text and ignore garbage.
            and format result properly for dosage and frequency , provide correct information without making errors in frequency and dosage.

            Guidelines:
            - Correct obvious OCR mistakes when the meaning is clear.
            - Do not invent information that is not present.
            - Only include medicines that appear to be prescribed.
            - Do not repeat same medication
            - if there is spelling mistake in the medication and you found that corrected word is related or can be taken without any harmful or drug-interaction with other drugs. then give that corrected medication. if your are 100% sure about it, else leave as it is.

            Common prescription abbreviations:
            OD = once daily
            BD = twice daily
            TDS = three times daily
            SOS = when required
            HS = at bedtime

            Extract the doctor name, hospital name, patient name, and medications.
            if found else give " " as output for absence of items.

            OCR TEXT:
            {formatted_text}
            """

        structured_data = structured_llm.invoke(prompt)

        # Remove duplicate medications based on drug name
        unique_meds = []
        seen = set()
        if structured_data.medications:
            for med in structured_data.medications:
                name_lower = med.drug_name.lower().strip()
                if name_lower not in seen:
                    seen.add(name_lower)
                    unique_meds.append(med)
            structured_data.medications = unique_meds

        extracted_drugs = [med.drug_name for med in structured_data.medications] if structured_data.medications else []

    except Exception as e:
        # I added this line so if it fails again, your terminal will tell you EXACTLY why
        print(f"🚨 Local LLM Parsing Error: {e}")
        structured_data = {"error": "Failed to parse text locally", "medications": []}
        extracted_drugs = []

    # --- Step D: Concurrent API Checks (DDI & Generics) ---
    async with httpx.AsyncClient() as client:
        ddi_task = check_drug_interactions(extracted_drugs, client)
        generic_task = get_generic_names(extracted_drugs, client)

        # Run both NIH requests at the exact same time
        ddi_results, generic_results = await asyncio.gather(ddi_task, generic_task)

    # Compile the final response
    response_payload = {
        "id": str(uuid.uuid4()),
        "timestamp": datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "filename": file.filename,
        "raw_extracted_text": formatted_text,
        "structured_data": structured_data.dict() if hasattr(structured_data, 'dict') else structured_data,
        "identified_drugs": extracted_drugs,
        "drug_interactions": ddi_results,
        "generic_names": generic_results  # NEW!
    }

    # Save to history cache
    scan_history_cache.insert(0, response_payload)  # Insert at beginning so newest is first

    # Keep cache from getting too huge (max 50 items)
    if len(scan_history_cache) > 50:
        scan_history_cache.pop()

    return response_payload


if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=8000)